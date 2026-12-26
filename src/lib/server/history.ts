// The versions of a document, worked out from its log of edits. Only who can write sees them (the
// routes ask `need()`): they hold everything that was ever deleted.
import * as Y from 'yjs';
import { files, words } from '#lib/project.ts';
import { Refused } from './access.ts';
import { db, now } from './db.ts';

/** After this long without an edit another version begins, */
const PAUSE = 10 * 60_000;
/** and after this long in any case. */
const LONGEST = 60 * 60_000;

export type Changed = {
	id: string;
	path: string;
	kind: 'new' | 'deleted' | 'renamed' | 'replaced' | 'changed';
	/** The path before, of a renamed one. */
	was?: string;
};
export type Version = {
	/** Its last edit. */
	seq: number;
	at: string;
	people: { user: string; display: string }[];
	files: Changed[];
	/** Given by somebody. */
	name: string | null;
	/** The versions of the package released from it. */
	released: string[];
	/** It began with going back to this version; `at` is empty if that one isn't kept any more. */
	back: { seq: number; at: string } | null;
};
type Mark = { seq: number; kind: 'name' | 'back'; text: string };
type Edit = { seq: number; user: string; at: string; data: Uint8Array; people: string | null };
const writers = (e: Pick<Edit, 'user' | 'people'>): string[] =>
	e.people ? JSON.parse(e.people) : [e.user];

/** The files, to compare: what they hold is only looked at where something was touched. */
type Seen = Map<string, { path: string; text?: string; blob?: string }>;
function compare(
	before: Seen,
	doc: Y.Doc,
	touched: Set<string>
): { after: Seen; files: Changed[] } {
	const after: Seen = new Map();
	const out: Changed[] = [];
	for (const { id, path, text, blob } of files(doc)) {
		const old = before.get(id);
		const is = {
			path,
			blob,
			text: text && (touched.has(id) || old?.text === undefined ? text.toString() : old.text)
		};
		after.set(id, is);
		if (!old) out.push({ id, path, kind: 'new' });
		else if (old.path !== path) out.push({ id, path, kind: 'renamed', was: old.path });
		else if (old.blob !== blob) out.push({ id, path, kind: 'replaced' });
		else if (old.text !== is.text) out.push({ id, path, kind: 'changed' });
	}
	for (const [id, { path }] of before) if (!after.has(id)) out.push({ id, path, kind: 'deleted' });
	return { after, files: out.sort((a, b) => (a.path < b.path ? -1 : 1)) };
}

/** The newest first. One in which nothing remained different is left out, if it has no name. */
export function versions(id: string): Version[] {
	const edits = db
		.query<Edit, [string]>(
			'SELECT seq, user, at, data, people FROM updates WHERE doc = ? ORDER BY seq'
		)
		.all(id);
	const marks = db.query<Mark, [string]>('SELECT seq, kind, text FROM marks WHERE doc = ?').all(id);
	const releases = db
		.query<{ seq: number; version: string }, [string]>(
			'SELECT seq, version FROM releases WHERE doc = ? AND seq IS NOT NULL ORDER BY rowid'
		)
		.all(id);
	const names = new Map(
		db
			.query<{ name: string; display: string }, [string]>(
				'SELECT name, display FROM users WHERE name IN (SELECT value FROM json_each(?))'
			)
			.all(JSON.stringify([...new Set(edits.flatMap(writers))]))
			.map((u) => [u.name, u.display])
	);
	// (what was there at first, or the oldest that is kept, is a version of its own)
	const ends = new Set([edits[0]?.seq, ...marks.map((m) => m.seq), ...releases.map((r) => r.seq)]);

	const doc = new Y.Doc();
	const touched = new Set<string>();
	doc.getMap('files').observeDeep((events) => {
		for (const e of events)
			if (e.path.length) touched.add(String(e.path[0]));
			else for (const key of e.keys.keys()) touched.add(key);
	});
	const out: Version[] = [];
	let seen: Seen = new Map();
	for (let i = 0; i < edits.length;) {
		const from = i;
		const began = Date.parse(edits[i].at);
		do i++;
		while (
			i < edits.length &&
			!ends.has(edits[i - 1].seq) &&
			Date.parse(edits[i].at) - Date.parse(edits[i - 1].at) < PAUSE &&
			Date.parse(edits[i].at) - began <= LONGEST
		);
		const these = edits.slice(from, i);
		touched.clear();
		doc.transact(() => {
			for (const e of these) Y.applyUpdate(doc, e.data);
		});
		const { seq, at } = these.at(-1)!;
		const { after, files } = compare(seen, doc, touched);
		seen = after;
		const name = marks.find((m) => m.seq === seq && m.kind === 'name')?.text ?? null;
		const released = releases.filter((r) => r.seq === seq).map((r) => r.version);
		if (!files.length && !name && !released.length) continue;
		// (noted at the edit before it)
		const back = marks.find((m) => m.seq === these[0].seq - 1 && m.kind === 'back');
		out.push({
			seq,
			at,
			people: [...new Set(these.flatMap(writers))].map((user) => ({
				user,
				display: names.get(user) ?? user
			})),
			files,
			name,
			released,
			back: back
				? { seq: Number(back.text), at: edits.find((e) => e.seq === Number(back.text))?.at ?? '' }
				: null
		});
	}
	doc.destroy();
	return out.reverse();
}

/** The document as it was after this edit. */
export function stateAt(id: string, seq: number): Y.Doc {
	const doc = new Y.Doc();
	const edits = db
		.query<{ data: Uint8Array }, [string, number]>(
			'SELECT data FROM updates WHERE doc = ? AND seq <= ? ORDER BY seq'
		)
		.all(id, Math.min(seq, Number.MAX_SAFE_INTEGER));
	doc.transact(() => {
		for (const e of edits) Y.applyUpdate(doc, e.data);
	});
	return doc;
}

export const isEdit = (id: string, seq: number) =>
	Number.isSafeInteger(seq) &&
	!!db.query('SELECT 1 FROM updates WHERE doc = ? AND seq = ?').get(id, seq);

const mark = (user: string, id: string, seq: number, kind: Mark['kind'], text: string) =>
	db.run(
		`INSERT INTO marks (doc, seq, kind, text, by, at) VALUES (?, ?, ?, ?, ?, ?)
		 ON CONFLICT (doc, seq, kind) DO UPDATE SET text = excluded.text, by = excluded.by,
		 at = excluded.at`,
		[id, seq, kind, text, user, now()]
	);
/** Null takes the name away. */
export function setName(user: string, id: string, seq: number, name: string | null) {
	if (!isEdit(id, seq)) throw new Refused('There is no such version.');
	if (name) mark(user, id, seq, 'name', name);
	else db.run("DELETE FROM marks WHERE doc = ? AND seq = ? AND kind = 'name'", [id, seq]);
}
/** The next edit goes back to version `to`. Said before it, so that what is there now ends a version
 *  and can be found again. */
export function markBack(user: string, id: string, to: number) {
	if (!isEdit(id, to)) throw new Refused('There is no such version.');
	const last = db
		.query<{ seq: number }, [string]>('SELECT max(seq) seq FROM updates WHERE doc = ?')
		.get(id)!.seq;
	mark(user, id, last, 'back', String(to));
}

// ---- keeping them only for a time ----

/** The setting `HISTORY_DAYS`: how long versions without a name are kept; null = for ever. */
export function daysKept(setting = process.env.HISTORY_DAYS): number | null {
	const s = setting?.trim() || '0';
	if (!/^\d{1,5}$/.test(s)) throw new Error(`HISTORY_DAYS is not a number of days: ${setting}`);
	return Number(s) || null;
}

/** Merges edits older than this into one, up to each version that has a name or was released and up
 *  to the last of them. What was written and deleted in between is gone then, for good: the one
 *  place that takes something from `updates` of a document that isn't deleted itself. */
export function forgetOld(days: number, at = new Date()) {
	const limit = new Date(at.getTime() - days * 24 * 60 * 60_000).toISOString();
	const docs = db
		.query<{ doc: string }, [string]>(
			'SELECT doc FROM updates WHERE at < ? GROUP BY doc HAVING count(*) > 1'
		)
		.all(limit);
	for (const { doc } of docs)
		try {
			mergeOld(doc, limit);
		} catch (e) {
			console.error(`the old edits of ${doc} stay as they are:`, e);
		}
}
function mergeOld(id: string, limit: string) {
	const all = db
		.query<{ seq: number; at: string }, [string]>(
			'SELECT seq, at FROM updates WHERE doc = ? ORDER BY seq'
		)
		.all(id);
	const young = all.findIndex((e) => e.at >= limit);
	const old = (young < 0 ? all : all.slice(0, young)).map((e) => e.seq);
	const named = db
		.query<{ seq: number }, [string, string]>(
			`SELECT seq FROM marks WHERE doc = ? AND kind = 'name'
			 UNION SELECT seq FROM releases WHERE doc = ? AND seq IS NOT NULL`
		)
		.all(id, id);
	const stay = new Set([old.at(-1), ...named.map((n) => n.seq)]);
	if (old.every((seq) => stay.has(seq))) return;

	const edit = db.query<Pick<Edit, 'user' | 'people' | 'data'>, [string, number]>(
		'SELECT user, people, data FROM updates WHERE doc = ? AND seq = ?'
	);
	const content = (d: Y.Doc) =>
		JSON.stringify([
			files(d).map((f) => [f.id, f.path, f.blob ?? f.text!.toString()]),
			words(d).sort(),
			[...Y.decodeStateVector(Y.encodeStateVector(d))].sort(([a], [b]) => a - b)
		]);
	const was = new Y.Doc();
	const now = new Y.Doc();
	const merged: { seq: number; data: Uint8Array; people: string }[] = [];
	let from = 0;
	for (let i = 0; i < old.length; i++) {
		if (!stay.has(old[i])) continue;
		const sv = Y.encodeStateVector(was);
		const people = new Set<string>();
		was.transact(() => {
			for (const seq of old.slice(from, i + 1)) {
				const e = edit.get(id, seq)!;
				Y.applyUpdate(was, e.data);
				for (const p of writers(e)) people.add(p);
			}
		});
		const one = Y.encodeStateAsUpdate(was, sv);
		Y.applyUpdate(now, one);
		if (was.store.pendingStructs || now.store.pendingStructs || content(was) !== content(now))
			throw new Error('merged it would be another document');
		if (i > from) merged.push({ seq: old[i], data: one, people: JSON.stringify([...people]) });
		from = i + 1;
	}
	db.transaction(() => {
		for (const m of merged)
			db.run('UPDATE updates SET data = ?, people = ? WHERE doc = ? AND seq = ?', [
				m.data,
				m.people,
				id,
				m.seq
			]);
		for (const seq of old)
			if (!stay.has(seq)) db.run('DELETE FROM updates WHERE doc = ? AND seq = ?', [id, seq]);
		// (only there to load faster; it may be older than a deletion)
		db.run('DELETE FROM snapshots WHERE doc = ?', [id]);
		db.run(
			`DELETE FROM marks WHERE doc = $id AND kind = 'back'
			 AND seq NOT IN (SELECT seq FROM updates WHERE doc = $id)`,
			{ $id: id } as never
		);
	})();
	was.destroy();
	now.destroy();
}
