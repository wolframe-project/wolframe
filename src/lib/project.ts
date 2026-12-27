// The shape of a document's `Y.Doc`, for browser and server: a map `files` from file id to
// `{ path, text: Y.Text }` or `{ path, blob: hash }`. Names and files sync like text does. And a map
// `words`: those that are spelt right in this document, each with `true`.
import * as Y from 'yjs';

export type FileEntry = { id: string; path: string; text?: Y.Text; blob?: string };

const map = (doc: Y.Doc) => doc.getMap<unknown>('files');
const entry = (doc: Y.Doc, id: string) => {
	const e = map(doc).get(id);
	return e instanceof Y.Map ? (e as Y.Map<unknown>) : null;
};
/** Older ids are smaller, so the older of two files with one path keeps it. */
const newId = () =>
	Date.now().toString(36).padStart(9, '0') + crypto.randomUUID().replaceAll('-', '').slice(0, 8);

/** The path as it is stored, or null if it isn't one. Relative, with `/`. */
export function cleanPath(path: string): string | null {
	const p = path.normalize('NFC');
	const bad = p
		.split('/')
		.some((s) => !s.trim() || s === '.' || s === '..' || /[\\\p{Cc}]/u.test(s));
	return bad || p.length > 200 ? null : p;
}
function valid(path: string) {
	const p = cleanPath(path);
	if (!p) throw new Error(`Not a valid name: ${path}`);
	return p;
}

/** `a/b.typ` → `a/b (2).typ` */
export function numbered(path: string, n: number) {
	const [, stem, ext] = /^(.*?[^/])(\.[^./]*)?$/.exec(path)!;
	return `${stem} (${n})${ext ?? ''}`;
}

/** The files, sorted by path. Two files can get the same path (made offline on two machines): the
 *  smaller id keeps it, the others are shown with a number. It isn't written back, so every client
 *  works out the same names. */
export function files(doc: Y.Doc): FileEntry[] {
	const all: FileEntry[] = [];
	for (const id of [...map(doc).keys()].sort()) {
		const e = entry(doc, id);
		const [path, text, blob] = [e?.get('path'), e?.get('text'), e?.get('blob')];
		if (typeof path !== 'string') continue;
		const at = { id, path: cleanPath(path) ?? 'unnamed' };
		if (text instanceof Y.Text) all.push({ ...at, text });
		else if (typeof blob === 'string' && /^[0-9a-f]{64}$/.test(blob)) all.push({ ...at, blob });
	}
	const folders = new Set(
		all.flatMap(({ path }) => {
			const parts = path.split('/').slice(0, -1);
			return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
		})
	);
	const taken = new Set<string>();
	const later = all.filter(({ path }) => {
		if (taken.has(path) || folders.has(path)) return true;
		taken.add(path);
		return false;
	});
	for (const f of later) {
		let n = 2;
		while (taken.has(numbered(f.path, n)) || folders.has(numbered(f.path, n))) n++;
		f.path = numbered(f.path, n);
		taken.add(f.path);
	}
	return all.sort((a, b) => (a.path < b.path ? -1 : 1));
}

function add(doc: Y.Doc, path: string, key: 'text' | 'blob', value: unknown) {
	const id = newId();
	map(doc).set(
		id,
		new Y.Map<unknown>([
			['path', valid(path)],
			[key, value]
		])
	);
	return id;
}
/** Line ends become `\n`: the editor counts them as one character, so must the text. */
export const plain = (text: string) => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
export const addText = (doc: Y.Doc, path: string, text: string) =>
	add(doc, path, 'text', new Y.Text(plain(text)));
export const addBlob = (doc: Y.Doc, path: string, hash: string) => add(doc, path, 'blob', hash);

export function rename(doc: Y.Doc, id: string, path: string) {
	entry(doc, id)?.set('path', valid(path));
}
export function removeFile(doc: Y.Doc, id: string) {
	map(doc).delete(id);
}
/** Removes them; the function returned puts them back. */
export function removeFiles(doc: Y.Doc, ids: string[]): () => void {
	const mine = {};
	const undo = new Y.UndoManager(map(doc), { trackedOrigins: new Set([mine]) });
	doc.transact(() => ids.forEach((id) => map(doc).delete(id)), mine);
	return () => {
		undo.undo();
		undo.destroy();
	};
}
/** Other contents for the same file. */
export function replaceFile(doc: Y.Doc, id: string, to: { text: string } | { blob: string }) {
	const e = entry(doc, id);
	if (!e) return;
	doc.transact(() => {
		const old = e.get('text');
		if ('blob' in to) {
			e.set('blob', to.blob);
			e.delete('text');
		} else if (old instanceof Y.Text) {
			old.delete(0, old.length);
			old.insert(0, plain(to.text));
		} else {
			e.set('text', new Y.Text(plain(to.text)));
			e.delete('blob');
		}
	});
}

export const words = (doc: Y.Doc): string[] => [...doc.getMap('words').keys()];
export function addWord(doc: Y.Doc, word: string) {
	if (word.trim() && word.length <= 100) doc.getMap('words').set(word, true);
}

/** The id of the file to compile: the one that was chosen, or what looks like it. */
export function mainOf(all: FileEntry[], chosen: string | null | undefined): string {
	if (all.some((f) => f.id === chosen)) return chosen!;
	const path = guessMain(all.map((f) => f.path));
	return all.find((f) => f.path === path)?.id ?? '';
}

/** The file to compile: `main.typ`, else the only `.typ` at the top, else the first. */
export function guessMain(paths: string[]): string | null {
	const typ = paths.filter((p) => p.endsWith('.typ')).sort();
	const top = typ.filter((p) => !p.includes('/'));
	if (typ.includes('main.typ')) return 'main.typ';
	return (top.length === 1 ? top[0] : typ[0]) ?? null;
}
