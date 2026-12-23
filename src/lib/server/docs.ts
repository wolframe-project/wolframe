// Documents: the append-only log of Yjs updates, kept in memory as a `Y.Doc` while in use.
import * as Y from 'yjs';
import { addText, files, guessMain } from '#lib/project.ts';
import type { Role } from './access.ts';
import { db, now } from './db.ts';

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

/** A new document; `fill` puts its files in (an empty `main.typ` without it). */
export function create(user: string, title: string, fill?: (d: Y.Doc, id: string) => void): string {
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
			[id, user, title, all.find((f) => f.path === path)?.id ?? '', at, at]
		);
		store(id, 1, user, Y.encodeStateAsUpdate(doc));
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
		db.transaction(() => {
			store(id, seq, user, data);
			db.run('UPDATE documents SET edited = ? WHERE id = ?', [now(), id]);
		})();
		l.seq = seq;
		searchLater(id);
		for (const fn of listeners.get(id) ?? []) fn({ seq, data, client });
		return seq;
	} catch (e) {
		forget(id); // it may hold a part of the update
		throw e;
	}
}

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
	id: string;
	title: string;
	owner: string;
	main: string;
	created: string;
	edited: string;
	deleted: string | null;
	role: Role;
};

const REACHABLE = `SELECT d.id, d.title, d.owner, d.main, d.created, d.edited, d.deleted,
	CASE WHEN d.owner = $user THEN 'owner' ELSE m.role END role
	FROM documents d LEFT JOIN members m ON m.doc = d.id AND m.user = $user
	WHERE (d.owner = $user OR (m.role IS NOT NULL AND d.deleted IS NULL))`;

/** Everything the user can open, the last edited first, and their own trash (`deleted` is set). */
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

/** Documents that hold every word (as the start of a word), in the title or any file. */
export function find(user: string, q: string): Hit[] {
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
			return { ...d, path, snippet: escape(snippet) };
		});
}
