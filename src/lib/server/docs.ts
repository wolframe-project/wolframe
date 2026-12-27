// Documents: the append-only log of Yjs updates, kept in memory as a `Y.Doc` while in use.
import { readFileSync } from 'node:fs';
import * as Y from 'yjs';
import {
	addBlob,
	addText,
	addWord,
	type FileEntry,
	files,
	guessMain,
	words
} from '#lib/project.ts';
import { asText, type Packed } from '#lib/zip.ts';
import { RANK_IN_SQL, TEAM, type Role } from './access.ts';
import { blobPath, db, now, putBlob, reclaimBlob } from './db.ts';
import { documentGone } from './git/store.ts';
import { manifest } from './manifest.ts';
import { namespaceOf } from './namespace.ts';

const IDLE = 5 * 60_000;
const SEARCH_DELAY = 2000;

/** The bytes aren't a Yjs update. */
export class BadUpdate extends Error {}
/** The update builds on edits the server doesn't have (e.g. it was restored from a backup): the
 *  browser has to send everything the server lacks. */
export class MissingEdits extends Error {}

export type Stored = { seq: number; data: Uint8Array; client?: string };
type Live = {
	doc: Y.Doc;
	seq: number;
	/** What the last applied update really changed, null if nothing. */
	change: Uint8Array | null;
	idle?: ReturnType<typeof setTimeout>;
};

const live = new Map<string, Live>();
const listeners = new Map<string, Set<(e: Stored) => void>>();

const lastSeq = (id: string) =>
	db
		.query<{ seq: number | null }, [string]>('SELECT max(seq) seq FROM updates WHERE doc = ?')
		.get(id)?.seq ?? 0;

export const updatesAfter = (id: string, seq: number) =>
	db
		.query<{ seq: number; data: Uint8Array }, [string, number]>(
			'SELECT seq, data FROM updates WHERE doc = ? AND seq > ? ORDER BY seq'
		)
		.all(id, seq);

function load(id: string): Live {
	let l = live.get(id);
	if (!l) {
		const seq = lastSeq(id);
		if (!seq) throw new Error(`No document ${id}`);
		const doc = new Y.Doc();
		const snap = db
			.query<{ seq: number; data: Uint8Array }, [string]>(
				'SELECT seq, data FROM snapshots WHERE doc = ?'
			)
			.get(id);
		doc.transact(() => {
			if (snap) Y.applyUpdate(doc, snap.data);
			for (const u of updatesAfter(id, snap?.seq ?? 0)) Y.applyUpdate(doc, u.data);
		});
		const fresh: Live = { doc, seq, change: null };
		doc.on('update', (u: Uint8Array) => (fresh.change = u));
		live.set(id, (l = fresh));
	}
	clearTimeout(l.idle);
	l.idle = setTimeout(() => {
		snapshot(id);
		forget(id);
	}, IDLE);
	l.idle.unref();
	return l;
}

export const isLoaded = (id: string) => live.has(id);
/** Drops the copy in memory; the next use reads it from the database. */
export function forget(id: string) {
	clearTimeout(live.get(id)?.idle);
	live.get(id)?.doc.destroy();
	live.delete(id);
}

export function snapshot(id: string) {
	const { doc, seq } = load(id);
	const had = db
		.query<{ seq: number }, [string]>('SELECT seq FROM snapshots WHERE doc = ?')
		.get(id);
	if (had?.seq === seq) return;
	db.run('INSERT OR REPLACE INTO snapshots (doc, seq, at, data) VALUES (?, ?, ?, ?)', [
		id,
		seq,
		now(),
		Y.encodeStateAsUpdate(doc)
	]);
}

const store = (id: string, seq: number, user: string, data: Uint8Array) =>
	db.run('INSERT INTO updates (doc, seq, user, at, data) VALUES (?, ?, ?, ?, ?)', [
		id,
		seq,
		user,
		now(),
		data
	]);

const ownerOf = (id: string) =>
	db.query<{ owner: string }, [string]>('SELECT owner FROM documents WHERE id = ?').get(id)!.owner;

/** Writes down what `typst.toml` says, with every change: packages are found by it. */
function noteManifest(id: string, all: FileEntry[]) {
	const m = manifest(all);
	if (!m) return void db.run('DELETE FROM manifests WHERE doc = ?', [id]);
	const [name, version] = 'fault' in m ? [null, null] : [m.name, m.version];
	namespaceOf(ownerOf(id));
	db.run(
		`INSERT INTO manifests (doc, name, version, data) VALUES (?, ?, ?, ?)
		 ON CONFLICT (doc) DO UPDATE SET name = excluded.name, version = excluded.version,
		 data = excluded.data WHERE data != excluded.data`,
		[id, name, version, JSON.stringify(m)]
	);
}
/** At the start, once: documents that had a `typst.toml` before there were packages, or before
 *  their owners had namespaces. */
export function catchUpManifests() {
	if (db.query<{ user_version: number }, []>('PRAGMA user_version').get()!.user_version >= 2)
		return;
	for (const { id } of db.query<{ id: string }, []>('SELECT id FROM documents').all())
		noteManifest(id, filesOf(id));
	db.run('PRAGMA user_version = 2');
}

/** A new document; `fill` puts its files in (an empty `main.typ` without it). `owner` can be a
 *  team that the user may put documents in. */
export function create(
	user: string,
	title: string,
	fill?: (d: Y.Doc, id: string) => void,
	owner = user
): string {
	const id = crypto.randomUUID();
	const doc = new Y.Doc();
	if (fill) fill(doc, id);
	else addText(doc, 'main.typ', '');
	const all = files(doc);
	const path = guessMain(all.map((f) => f.path));
	db.transaction(() => {
		const at = now();
		db.run(
			'INSERT INTO documents (id, owner, title, main, created, edited) VALUES (?, ?, ?, ?, ?, ?)',
			[id, owner, title, all.find((f) => f.path === path)?.id ?? '', at, at]
		);
		store(id, 1, user, Y.encodeStateAsUpdate(doc));
		noteManifest(id, all);
	})();
	doc.destroy();
	searchLater(id);
	return id;
}

/** Stores an update and tells the listeners. Returns its number, or null if it held nothing new.
 *  Throws `BadUpdate` or `MissingEdits`; the document is then as before. */
export function append(
	id: string,
	user: string,
	update: Uint8Array,
	client?: string
): number | null {
	const l = load(id);
	l.change = null;
	try {
		try {
			Y.applyUpdate(l.doc, update);
		} catch {
			throw new BadUpdate('Not a Yjs update');
		}
		// Yjs keeps such an update aside without a word, and it would be gone after a restart
		if (l.doc.store.pendingStructs || l.doc.store.pendingDs)
			throw new MissingEdits('Builds on edits that are not here');
		if (!l.change) return null;
		const data: Uint8Array = l.change;
		const seq = l.seq + 1;
		const all = files(l.doc);
		db.transaction(() => {
			store(id, seq, user, data);
			noteManifest(id, all);
			db.run('UPDATE documents SET edited = ? WHERE id = ?', [now(), id]);
		})();
		l.seq = seq;
		for (const f of all) if (f.blob) reclaimBlob(id, f.blob);
		searchLater(id);
		for (const fn of listeners.get(id) ?? []) fn({ seq, data, client });
		return seq;
	} catch (e) {
		forget(id); // it may hold a part of the update
		throw e;
	}
}

/** Was one of the edits after `seq` made before `at`? */
export const anyBefore = (id: string, seq: number, at: string) =>
	!!db.query('SELECT 1 FROM updates WHERE doc = ? AND seq > ? AND at < ? LIMIT 1').get(id, seq, at);

/** All the caller lacks, given their state vector, and what the server has. */
export function state(id: string, sv?: Uint8Array) {
	const { doc, seq } = load(id);
	return { update: Y.encodeStateAsUpdate(doc, sv), seq, sv: Y.encodeStateVector(doc) };
}

export const filesOf = (id: string) => files(load(id).doc);

export function listen(id: string, fn: (e: Stored) => void): () => void {
	const set = listeners.get(id) ?? new Set();
	listeners.set(id, set.add(fn));
	return () => {
		set.delete(fn);
		if (!set.size && listeners.get(id) === set) listeners.delete(id);
	};
}

export type DocInfo = {
	/** The folder of its owner's it is in, null = the top. */
	folder: string | null;
	/** When the picture of the first page was made, null = there is none. */
	picture: string | null;
	id: string;
	title: string;
	/** A user, or a team as `team:<id>`. */
	owner: string;
	/** To show. */
	ownerName: string;
	/** The id of the team that owns it. */
	team: string | null;
	/** 1: single people were added to it. */
	shared: 0 | 1;
	/** 1: this user is one of them, and not in the team that owns it. */
	guest: 0 | 1;
	main: string;
	created: string;
	edited: string;
	deleted: string | null;
	/** 1: it has a `typst.toml`. */
	package: 0 | 1;
	role: Role;
};

const REACHABLE = `SELECT d.id, d.title, d.owner, d.main, d.created, d.edited, d.deleted, d.role,
	coalesce(t.name, u.display, d.owner) ownerName, t.id team, l.folder, p.at picture,
	EXISTS (SELECT 1 FROM members WHERE doc = d.id) shared,
	EXISTS (SELECT 1 FROM manifests WHERE doc = d.id) package,
	d.owner != $user AND NOT EXISTS (
		SELECT 1 FROM team_members WHERE user = $user AND '${TEAM}' || team = d.owner
	) guest
	FROM (
		SELECT d.*, CASE ${RANK_IN_SQL} WHEN 3 THEN 'owner' WHEN 2 THEN 'write' WHEN 1 THEN 'read' END role
		FROM documents d
	) d
	LEFT JOIN teams t ON d.owner = '${TEAM}' || t.id LEFT JOIN users u ON u.name = d.owner
	LEFT JOIN placed l ON l.doc = d.id AND l.user = d.owner LEFT JOIN pictures p ON p.doc = d.id
	WHERE (d.role = 'owner' OR (d.role IS NOT NULL AND d.deleted IS NULL))`;

/** Everything the user can open, the last edited first, and the trash of what they own (`deleted` is
 *  set). */
export const list = (user: string) =>
	db.query<DocInfo, { $user: string }>(`${REACHABLE} ORDER BY d.edited DESC`).all({ $user: user });

// ---- search ----

const waiting = new Map<string, ReturnType<typeof setTimeout>>();

function searchLater(id: string) {
	if (waiting.has(id)) return;
	const t = setTimeout(() => {
		try {
			index(id);
		} catch (e) {
			console.error(`search text of ${id} not written`, e);
		}
	}, SEARCH_DELAY);
	t.unref();
	waiting.set(id, t);
}

function index(id: string) {
	clearTimeout(waiting.get(id));
	waiting.delete(id);
	const title = db
		.query<{ title: string }, [string]>('SELECT title FROM documents WHERE id = ?')
		.get(id)?.title;
	db.transaction(() => {
		db.run('DELETE FROM fts WHERE doc = ?', [id]);
		if (title === undefined) return; // removed meanwhile
		const { doc, seq } = load(id);
		const add = (path: string, text: string) =>
			db.run('INSERT INTO fts (doc, path, text) VALUES (?, ?, ?)', [id, path, text]);
		add('', title);
		for (const f of files(doc)) if (f.text) add(f.path, f.text.toString());
		db.run('UPDATE documents SET searched = ? WHERE id = ?', [seq, id]);
	})();
}

/** Writes what is still waiting. */
export function flushSearch() {
	for (const id of [...waiting.keys()]) index(id);
}

/** At the start: documents edited just before the server went away. */
export function catchUpSearch() {
	for (const { id } of db
		.query<{ id: string }, []>(
			`SELECT id FROM documents d
			 WHERE searched < (SELECT max(seq) FROM updates WHERE doc = d.id)`
		)
		.all())
		index(id);
}

export type Hit = DocInfo & { path: string; snippet: string };

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escape = (s: string) =>
	s
		.replace(/[&<>"]/g, (c) => ESC[c])
		.replaceAll('\u0001', '<mark>')
		.replaceAll('\u0002', '</mark>');

/** Documents that hold every word (as the start of a word), in the title or any file. The snippet is
 *  plain text, U+0001 and U+0002 around each hit. */
export function hits(user: string, q: string): Hit[] {
	const words = (q.match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).map((w) => `"${w}"*`);
	if (!words.length) return [];
	const holding = db.query<{ doc: string }, [string]>('SELECT doc FROM fts WHERE fts MATCH ?');
	const sets = words.map((w) => new Set(holding.all(w).map((r) => r.doc)));
	const best = db.query<{ path: string; snippet: string }, [string, string]>(
		`SELECT path, snippet(fts, 2, char(1), char(2), '…', 16) snippet FROM fts
		 WHERE fts MATCH ? AND doc = ? ORDER BY path = '', rank LIMIT 1`
	);
	return list(user)
		.filter((d) => !d.deleted && sets.every((s) => s.has(d.id)))
		.slice(0, 50)
		.map((d) => {
			const { path, snippet } = best.get(words.join(' OR '), d.id)!;
			return { ...d, path, snippet };
		});
}

/** The same with the snippet as HTML. */
export const find = (user: string, q: string): Hit[] =>
	hits(user, q).map((h) => ({ ...h, snippet: escape(h.snippet) }));

// ---- the document itself ----

export const info = (user: string, id: string) =>
	db
		.query<DocInfo, { $user: string; $id: string }>(`${REACHABLE} AND d.id = $id`)
		.get({ $user: user, $id: id });

export function setMeta(id: string, { title, main }: { title?: string; main?: string }) {
	if (title !== undefined) {
		db.run('UPDATE documents SET title = ? WHERE id = ?', [title, id]);
		searchLater(id);
	}
	if (main !== undefined) db.run('UPDATE documents SET main = ? WHERE id = ?', [main, id]);
}

/** How long something stays in the trash. */
const KEPT = 30 * 86_400_000;
export const goneAt = (deleted: string) => new Date(Date.parse(deleted) + KEPT).toISOString();

/** Gives it to another owner; whether that is allowed is decided in `teams.ts`. */
export const setOwner = (id: string, owner: string) =>
	db.transaction(() => {
		db.run('UPDATE documents SET owner = ? WHERE id = ?', [owner, id]);
		db.run('DELETE FROM placed WHERE doc = ?', [id]);
		db.run('DELETE FROM members WHERE doc = ? AND user = ?', [id, owner]);
		noteManifest(id, filesOf(id));
	})();

/** Into the trash, or with null out of it. */
export const setDeleted = (id: string, at: string | null) =>
	db.run('UPDATE documents SET deleted = ? WHERE id = ?', [at, id]);

/** The current files and blobs as a new document of the user's, or of a team, without the history. */
export function copy(user: string, from: string, title: string, owner = user): string {
	const all = filesOf(from);
	const main = all.find((f) => f.id === mainOf(from))?.path;
	return db.transaction(() => {
		const fill = (d: Y.Doc, id: string) => {
			for (const f of all) {
				if (f.text) addText(d, f.path, f.text.toString());
				else if (hasBlob(from, f.blob!)) {
					addBlob(d, f.path, f.blob!);
					db.run('INSERT OR IGNORE INTO doc_blobs (doc, hash) VALUES (?, ?)', [id, f.blob!]);
				}
			}
			for (const w of words(load(from).doc)) addWord(d, w);
		};
		const id = create(user, title, fill, owner);
		const same = filesOf(id).find((f) => f.path === main);
		if (same) setMeta(id, { main: same.id });
		db.run(
			'INSERT INTO pictures (doc, at, type, data) SELECT ?, at, type, data FROM pictures WHERE doc = ?',
			[id, from]
		);
		return id;
	})();
}
const mainOf = (id: string) =>
	db.query<{ main: string }, [string]>('SELECT main FROM documents WHERE id = ?').get(id)?.main;

/** Was this blob uploaded to, or copied into, this document? */
export const hasBlob = (id: string, hash: string) =>
	!!db.query('SELECT 1 FROM doc_blobs WHERE doc = ? AND hash = ?').get(id, hash);

/** Removes for good what has been in the trash for 30 days. The blobs go with `cleanBlobs()`,
 *  releases stay. */
export function purge() {
	const old = new Date(Date.now() - KEPT).toISOString();
	for (const { id } of db
		.query<{ id: string }, [string]>('SELECT id FROM documents WHERE deleted < ?')
		.all(old)) {
		clearTimeout(waiting.get(id));
		waiting.delete(id);
		forget(id);
		documentGone(id);
		db.transaction(() => {
			for (const t of [
				...['updates', 'snapshots', 'members', 'doc_blobs', 'fts', 'placed', 'pictures'],
				...['manifests', 'uses', 'marks', 'runs']
			])
				db.run(`DELETE FROM ${t} WHERE doc = ?`, [id]);
			db.run('DELETE FROM documents WHERE id = ?', [id]);
		})();
	}
}

/** A new document from these files. */
export const fromFiles = (user: string, title: string, all: Packed[], owner = user): string =>
	db.transaction(() => {
		const fill = (d: Y.Doc, id: string) => {
			for (const { path, bytes } of all) {
				const text = asText(path, bytes);
				if (text === null) addBlob(d, path, putBlob(id, bytes));
				else addText(d, path, text);
			}
		};
		return create(user, title, fill, owner);
	})();

/** The current files with their bytes. */
export function packed(id: string): Packed[] {
	return filesOf(id).flatMap(({ path, text, blob }) => {
		if (text) return { path, bytes: new TextEncoder().encode(text.toString()) };
		// named, but not uploaded (yet)
		if (!hasBlob(id, blob!)) return [];
		return { path, bytes: new Uint8Array(readFileSync(blobPath(blob!))) };
	});
}
