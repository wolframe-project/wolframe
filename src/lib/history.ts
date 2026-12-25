// Going back to an earlier version of a document. It is an edit like any other: the history keeps
// what was there before, and what others type meanwhile stays.
import { diff } from '@codemirror/merge';
import * as Y from 'yjs';
import { files } from './project.ts';
import type { Changed } from './server/history.ts';

type Entry = { path: unknown; text?: Y.Text; blob?: unknown };
const map = (doc: Y.Doc) => doc.getMap<unknown>('files');
function read(doc: Y.Doc, id: string): Entry | null {
	const e = map(doc).get(id);
	if (!(e instanceof Y.Map)) return null;
	const text = e.get('text');
	return { path: e.get('path'), blob: e.get('blob'), ...(text instanceof Y.Text && { text }) };
}

/** Half an emoji can't be cut off: Yjs would replace the rest. */
const inside = (s: string, i: number) =>
	/[\uD800-\uDBFF]/.test(s[i - 1] ?? '') && /[\uDC00-\uDFFF]/.test(s[i] ?? '');

/** Makes a text like `to`, touching only what differs: cursors in the rest stay. */
function rewrite(text: Y.Text, to: string) {
	const from = text.toString();
	let end = from.length + 1;
	for (const c of [...diff(from, to, { scanLimit: 500, timeout: 300 })].reverse()) {
		let { fromA: a, toA: b, fromB: x, toB: y } = c;
		if (inside(from, a) || inside(to, x)) {
			a--;
			x--;
		}
		if (inside(from, b) || inside(to, y)) {
			b++;
			y++;
		}
		b = Math.min(b, end);
		text.delete(a, b - a);
		text.insert(a, to.slice(x, y));
		end = a;
	}
}

/** Makes these files (all, without `ids`) as they are in `old`: deleted ones come back under their
 *  id, ones that weren't there go. */
export function become(doc: Y.Doc, old: Y.Doc, ids?: string[], origin?: unknown) {
	doc.transact(() => {
		for (const id of ids ?? new Set([...map(doc).keys(), ...map(old).keys()])) {
			const was = read(old, id);
			const is = read(doc, id);
			if (!was) {
				map(doc).delete(id);
				continue;
			}
			if (!is) {
				const fields: [string, unknown][] = [['path', was.path]];
				if (was.text) fields.push(['text', new Y.Text(was.text.toString())]);
				else fields.push(['blob', was.blob]);
				map(doc).set(id, new Y.Map(fields));
				continue;
			}
			const e = map(doc).get(id) as Y.Map<unknown>;
			if (is.path !== was.path) e.set('path', was.path);
			if (was.text) {
				if (is.text) rewrite(is.text, was.text.toString());
				else {
					e.set('text', new Y.Text(was.text.toString()));
					e.delete('blob');
				}
			} else if (is.text || is.blob !== was.blob) {
				e.set('blob', was.blob);
				e.delete('text');
			}
		}
	}, origin);
}
/** The same in an open document; the function returned undoes it. */
export function bringBack(doc: Y.Doc, old: Y.Doc, ids?: string[]): () => void {
	const mine = {};
	const undo = new Y.UndoManager(map(doc), { trackedOrigins: new Set([mine]) });
	become(doc, old, ids, mine);
	return () => {
		undo.undo();
		undo.destroy();
	};
}

/** What going back to `old` would do to each file of `doc`: `new` ones come back, `deleted` ones go. */
export function whatChanges(doc: Y.Doc, old: Y.Doc): Changed[] {
	const [now, was] = [doc, old].map((d) => new Map(files(d).map((f) => [f.id, f])));
	const out: Changed[] = [];
	for (const { id, path, text, blob } of was.values()) {
		const is = now.get(id);
		if (!is) out.push({ id, path, kind: 'new' });
		else if (is.blob !== blob) out.push({ id, path, kind: 'replaced' });
		else if (text?.toString() !== is.text?.toString()) out.push({ id, path, kind: 'changed' });
		else if (is.path !== path) out.push({ id, path, kind: 'renamed', was: is.path });
	}
	for (const { id, path } of now.values())
		if (!was.has(id)) out.push({ id, path, kind: 'deleted' });
	return out;
}

/** Chosen on the page with the history, done by the page with the document, where it can be undone. */
export type Later = {
	doc: string;
	seq: number;
	old: Y.Doc;
	/** Only these files. */
	ids?: string[];
	/** What to say afterwards. */
	says: string;
};
let waiting: Later | null = null;
export const doLater = (what: Later) => void (waiting = what);
/** Once, and only for the document it is about. */
export function takeLater(doc: string): Later | null {
	const w = waiting;
	waiting = null;
	return w?.doc === doc ? w : null;
}
