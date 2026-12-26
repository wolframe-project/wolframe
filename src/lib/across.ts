// Changes in several files at once: finding and replacing, and what a new name means elsewhere.
import * as Y from 'yjs';
import { count } from './count.ts';
import type { Change } from './core/types.ts';
import { files, type FileEntry } from './project.ts';

export type Query = { find: string; exact: boolean; regexp: boolean };
export type Hit = {
	/** The file's id. */
	id: string;
	from: number;
	to: number;
	/** From 1. */
	line: number;
	/** The line around it, and what was found. */
	before: string;
	text: string;
	after: string;
	/** The groups of a regular expression. */
	groups: (string | undefined)[];
};
export type Found = { file: FileEntry; hits: Hit[] };

/** More aren't listed: nobody goes through them one by one. */
export const MOST = 5000;

/** Null: not a regular expression. */
function pattern({ find, exact, regexp }: Query): RegExp | null {
	const text = regexp ? find : find.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
	try {
		return new RegExp(text, exact ? 'gmu' : 'gimu');
	} catch {
		return null;
	}
}

/** Where it is in the text files, by path. Null if it isn't a regular expression. */
export function search(all: FileEntry[], query: Query, most = MOST): Found[] | null {
	const re = pattern(query);
	if (!re) return null;
	if (!query.find) return [];
	let left = most;
	const out: Found[] = [];
	for (const file of all) {
		const text = file.text?.toString();
		if (!text) continue;
		const hits: Hit[] = [];
		let [line, start] = [1, 0]; // of the line the last one is in
		for (const m of text.matchAll(re)) {
			if (!m[0]) continue;
			if (!left--) break;
			for (let n; (n = text.indexOf('\n', start)) >= 0 && n < m.index; start = n + 1) line++;
			const to = m.index + m[0].length;
			const end = text.indexOf('\n', to);
			hits.push({
				id: file.id,
				from: m.index,
				to,
				line,
				before: text.slice(start, m.index).trimStart(),
				text: m[0],
				after: text.slice(to, end < 0 ? undefined : end),
				groups: m.slice(1)
			});
		}
		if (hits.length) out.push({ file, hits });
		if (left < 0) break;
	}
	return out;
}

/** What it becomes: `$1`, `$&` and `\n` mean something with a regular expression, as in the panel of
 *  one file. */
export function replacement(hit: Hit, by: string, { regexp }: Query): string {
	if (!regexp) return by;
	return by.replace(/\\([nrt\\])|\$([$&]|\d+)/g, (all, escaped: string, group: string) => {
		if (escaped) return { n: '\n', r: '\n', t: '\t' }[escaped] ?? '\\';
		if (group === '$') return '$';
		if (group === '&') return hit.text;
		// `$12` is group 12, or group 1 and a 2
		for (let n = group.length; n; n--) {
			const i = +group.slice(0, n);
			if (i > 0 && i <= hit.groups.length) return (hit.groups[i - 1] ?? '') + group.slice(n);
		}
		return all;
	});
}

/** Runs it as one step; the function returned takes back only that, whatever was written since. */
export function undoable(doc: Y.Doc, run: () => void): () => void {
	const mine = {};
	const undo = new Y.UndoManager([doc.getMap('files'), doc.getMap('words')], {
		trackedOrigins: new Set([mine]),
		captureTimeout: 0
	});
	doc.transact(run, mine);
	return () => {
		undo.undo();
		undo.destroy();
	};
}

/** Writes the changes; places are those of the text now. */
export function write(doc: Y.Doc, changes: Change[]) {
	const by = Map.groupBy(changes, (c) => c.path);
	for (const f of files(doc)) {
		const all = by.get('/' + f.path)?.sort((a, b) => a.from - b.from);
		if (!all || !f.text) continue;
		// (as one edit of the text, so that the places stay right)
		const delta: { retain?: number; delete?: number; insert?: string }[] = [];
		let at = 0;
		for (const { from, to, text } of all) {
			if (from < at) continue;
			if (from > at) delta.push({ retain: from - at });
			// (in this order what is written beside it later stays there after an undo)
			if (text) delta.push({ insert: text });
			if (to > from) delta.push({ delete: to - from });
			at = to;
		}
		f.text.applyDelta(delta);
	}
}

/** What to write to replace those that are still there. */
export function replacing(doc: Y.Doc, hits: Hit[], by: string, query: Query): Change[] {
	const now = new Map(files(doc).map((f) => [f.id, f]));
	const texts = new Map([...now].map(([id, f]) => [id, f.text?.toString() ?? '']));
	return hits.flatMap((h) => {
		const file = now.get(h.id);
		if (!file || texts.get(h.id)!.slice(h.from, h.to) !== h.text) return [];
		return [{ path: '/' + file.path, from: h.from, to: h.to, text: replacement(h, by, query) }];
	});
}
/** "6 places in 3 files" */
export const placesIn = (all: { path: string }[]) =>
	`${count(all.length, 'place')} in ${count(new Set(all.map((c) => c.path)).size, 'file')}`;
