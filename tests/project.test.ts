import { describe, expect, test } from 'bun:test';
import * as Y from 'yjs';
import {
	addBlob,
	addText,
	cleanPath,
	files,
	guessMain,
	removeFile,
	removeFiles,
	rename,
	renameFolder,
	replaceFile
} from '../src/lib/project.ts';

const paths = (d: Y.Doc) =>
	files(d)
		.map((f) => f.path)
		.sort();
/** Both get everything the other has. */
function merge(a: Y.Doc, b: Y.Doc) {
	Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
	Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
}
const hash = 'ab'.repeat(32);

test('cleanPath', () => {
	expect(cleanPath('a/b.typ')).toBe('a/b.typ');
	expect(cleanPath('Übung.typ'.normalize('NFD'))).toBe('Übung.typ'.normalize('NFC'));
	for (const bad of [
		'../a',
		'a/../b',
		'./a',
		'/a',
		'a/',
		'a//b',
		'a\\b',
		'',
		'a\nb',
		'a\0',
		'x'.repeat(201)
	])
		expect(cleanPath(bad)).toBeNull();
});

describe('files', () => {
	test('texts and blobs, renamed and removed', () => {
		const d = new Y.Doc();
		const t = addText(d, 'main.typ', '= Hi');
		const b = addBlob(d, 'img/a.png', hash);
		expect(
			files(d)
				.find((f) => f.id === t)
				?.text?.toString()
		).toBe('= Hi');
		expect(files(d).find((f) => f.id === b)).toEqual({ id: b, path: 'img/a.png', blob: hash });
		rename(d, t, 'thesis.typ');
		expect(paths(d)).toEqual(['img/a.png', 'thesis.typ']);
		removeFile(d, b);
		expect(paths(d)).toEqual(['thesis.typ']);
		expect(() => rename(d, t, '../x')).toThrow();
		expect(() => addText(d, '/x', '')).toThrow();
	});
	test('line ends become \\n, as the editor counts them, and a BOM goes', () => {
		const d = new Y.Doc();
		addText(d, 'a.typ', '\uFEFFa\r\nb\rc');
		expect(files(d)[0].text!.toString()).toBe('a\nb\nc');
	});
	test('a folder is renamed with all in it, and only it', () => {
		const d = new Y.Doc();
		for (const p of ['img/a', 'img/x/b', 'imgs/c', 'img.typ']) addText(d, p, '');
		renameFolder(d, 'img', 'pics/old');
		expect(paths(d)).toEqual(['img.typ', 'imgs/c', 'pics/old/a', 'pics/old/x/b']);
		expect(() => renameFolder(d, 'pics', 'pics/in')).toThrow();
	});
	test('the same path twice: both reachable, with the same names on both sides', () => {
		const a = new Y.Doc();
		const b = new Y.Doc();
		addText(a, 'ch.typ', 'from a');
		addText(b, 'ch.typ', 'from b');
		addText(b, 'ch (2).typ', 'has that name already');
		merge(a, b);
		expect(paths(a)).toEqual(['ch (2).typ', 'ch (3).typ', 'ch.typ']);
		const all = (d: Y.Doc) => files(d).map((f) => [f.path, f.text!.toString()]);
		expect(all(a)).toEqual(all(b));
		expect(all(a)).toContainEqual(['ch (2).typ', 'has that name already']);
	});
	test('without an extension, and in a folder with a dot', () => {
		const d = new Y.Doc();
		for (let i = 0; i < 2; i++) addText(d, 'v1.2/README', '');
		expect(paths(d)).toEqual(['v1.2/README', 'v1.2/README (2)']);
	});
	test('a file cannot stand where a folder is', () => {
		const d = new Y.Doc();
		addText(d, 'a', '');
		addText(d, 'a/b', '');
		expect(paths(d)).toEqual(['a (2)', 'a/b']);
	});
	test('what another client wrote wrongly neither breaks nor escapes', () => {
		const d = new Y.Doc();
		const m = d.getMap('files');
		const entry = (o: object) => new Y.Map(Object.entries(o));
		m.set('1', entry({ path: '../../etc/passwd', text: new Y.Text('x') }));
		m.set('2', entry({ path: 'a.png', blob: '../x' }));
		m.set('3', 'nonsense');
		m.set('4', entry({ path: 7, text: 'plain' }));
		expect(files(d).map((f) => f.path)).toEqual(['unnamed']);
	});
});

test('guessMain', () => {
	expect(guessMain(['a.typ', 'main.typ'])).toBe('main.typ');
	expect(guessMain(['lib/x.typ', 'thesis.typ', 'refs.bib'])).toBe('thesis.typ');
	expect(guessMain(['b.typ', 'a.typ'])).toBe('a.typ');
	expect(guessMain(['lib/x.typ', 'a.png'])).toBe('lib/x.typ');
	expect(guessMain(['a.png'])).toBeNull();
});

test('replaced with other contents, a file stays the same file', () => {
	const d = new Y.Doc();
	const id = addText(d, 'a.typ', 'one');
	const text = files(d)[0].text!;
	replaceFile(d, id, { text: '\uFEFFtwo\r\n' });
	expect(files(d)[0].text).toBe(text); // an editor on it goes on
	expect(text.toString()).toBe('two\n');
	replaceFile(d, id, { blob: hash });
	expect(files(d)).toEqual([{ id, path: 'a.typ', blob: hash }]);
	replaceFile(d, id, { text: 'three' });
	expect(files(d)[0].text?.toString()).toBe('three');
	expect(files(d)[0].id).toBe(id);
});

test('removed files come back as they were, with what others did meanwhile', () => {
	const d = new Y.Doc();
	const a = addText(d, 'x/a.typ', 'text');
	const b = addBlob(d, 'x/b.png', hash);
	const c = addText(d, 'c.typ', '');
	const back = removeFiles(d, [a, b]);
	expect(paths(d)).toEqual(['c.typ']);
	files(d)[0].text!.insert(0, 'later');
	back();
	expect(paths(d)).toEqual(['c.typ', 'x/a.typ', 'x/b.png']);
	expect(
		files(d)
			.find((f) => f.id === a)
			?.text?.toString()
	).toBe('text');
	expect(files(d).find((f) => f.id === b)?.blob).toBe(hash);
	expect(
		files(d)
			.find((f) => f.id === c)
			?.text?.toString()
	).toBe('later');
});
