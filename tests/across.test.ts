import { expect, test } from 'bun:test';
import * as Y from 'yjs';
import {
	MOST,
	placesIn,
	replacing,
	search,
	write,
	type Hit,
	type Query
} from '../src/lib/across.ts';
import { addBlob, addText, addWord, files, rename, words } from '../src/lib/project.ts';
import { Steps, undoable } from '../src/lib/steps.ts';

const make = (all: Record<string, string>) => {
	const doc = new Y.Doc();
	for (const [p, t] of Object.entries(all)) addText(doc, p, t);
	addBlob(doc, 'plate.png', 'a'.repeat(64));
	return doc;
};
const texts = (doc: Y.Doc) =>
	Object.fromEntries(files(doc).flatMap((f) => (f.text ? [[f.path, f.text.toString()]] : [])));
const query = (find: string, more: Partial<Query> = {}): Query => ({
	find,
	exact: false,
	regexp: false,
	...more
});
function replace(doc: Y.Doc, hits: Hit[], by: string, q: Query) {
	const changes = replacing(doc, hits, by, q);
	return { says: placesIn(changes), undo: undoable(doc, () => write(doc, changes)).undo };
}
const found = (doc: Y.Doc, q: Query) =>
	search(files(doc), q)!.flatMap(({ file, hits }) =>
		hits.map((h) => `${file.path}:${h.line} ${h.before}[${h.text}]${h.after}`)
	);

test('finds in every text file, line by line', () => {
	const doc = make({ 'b.typ': 'x\n  a plate, a Plate\nend', 'a.bib': 'Plate' });
	expect(found(doc, query('plate'))).toEqual([
		'a.bib:1 [Plate]',
		'b.typ:2 a [plate], a Plate',
		'b.typ:2 a plate, a [Plate]'
	]);
	expect(found(doc, query('Plate', { exact: true }))).toHaveLength(2);
	expect(found(doc, query(''))).toEqual([]);
	expect(found(doc, query('(a'))).toEqual([]);
	expect(search(files(doc), query('(a', { regexp: true }))).toBeNull();
	expect(found(doc, query('x*', { regexp: true }))).toEqual(['b.typ:1 [x]']);
	expect(found(doc, query('^end$', { regexp: true }))).toEqual(['b.typ:3 [end]']);
});
test('emoji, special characters, more lines', () => {
	const doc = make({ 'a.typ': '🙂 $a.b$ *x*\n- c/d-e' });
	for (const f of ['a.b', '$', '*x*\n- c/d-e', '🙂', 'c/d-e'])
		expect(found(doc, query(f)).length).toBe(f === '$' ? 2 : 1);
});
test('not without end', () => {
	const doc = make({ 'a.typ': 'a'.repeat(MOST + 10), 'b.typ': 'a' });
	expect(found(doc, query('a'))).toHaveLength(MOST);
	expect(search(files(doc), query('a'), Infinity)![0].hits).toHaveLength(MOST + 10);
});
test('replaces all, and one undo takes it back', () => {
	const doc = make({ 'a.typ': 'one two one', 'b.typ': 'one', 'c.typ': 'two' });
	const before = texts(doc);
	const q = query('one');
	const hits = () => search(files(doc), q)!.flatMap((f) => f.hits);
	const r = replace(doc, hits(), 'three $& \\n', q);
	expect(r.says).toBe('3 places in 2 files');
	expect(texts(doc)['a.typ']).toBe('three $& \\n two three $& \\n');
	// written since, also right beside it
	files(doc)[0].text!.insert(0, 'new ');
	files(doc)[1].text!.insert(3, 'X');
	r.undo();
	expect(texts(doc)).toEqual({ ...before, 'a.typ': 'new one two one', 'b.typ': 'Xone' });
});
test('groups', () => {
	const doc = make({ 'a.typ': 'ab-cd' });
	const q = query('(\\w)(\\w)-(x)?', { regexp: true });
	const [{ hits }] = search(files(doc), q)!;
	replace(doc, hits, '$2$1$3$12$$1\\n\\\\$&$9', q);
	expect(texts(doc)['a.typ']).toBe('baa2$1\n\\ab-$9cd');
});
test('what has changed meanwhile stays', () => {
	const doc = make({ 'a.typ': 'one one', 'b.typ': 'one' });
	const q = query('one');
	const hits = search(files(doc), q)!.flatMap((f) => f.hits);
	files(doc)[0].text!.insert(5, 'x');
	expect(replace(doc, hits, 'two', q).says).toBe('2 places in 2 files');
	expect(texts(doc)).toEqual({ 'a.typ': 'two oxne', 'b.typ': 'two' });
});
test('changes of the compiler, with a new path in the same step', () => {
	const doc = make({ 'a.typ': '🙂 #image("p.png") b', 'b.typ': 'x' });
	const { undo } = undoable(doc, () => {
		write(doc, [
			{ path: '/a.typ', from: 19, to: 20, text: '' },
			{ path: '/a.typ', from: 10, to: 17, text: '"q.png"' },
			{ path: '/gone.typ', from: 0, to: 1, text: 'y' }
		]);
		rename(doc, files(doc)[1].id, 'c.typ');
		addWord(doc, 'Typst');
	});
	expect(texts(doc)).toEqual({ 'a.typ': '🙂 #image("q.png") ', 'c.typ': 'x' });
	expect(words(doc)).toEqual(['Typst']);
	undo();
	expect(texts(doc)).toEqual({ 'a.typ': '🙂 #image("p.png") b', 'b.typ': 'x' });
	expect(words(doc)).toEqual([]);
});

/** Steps, and an editor's undo for `a.typ`. */
function steps(doc: Y.Doc) {
	const [{ id, text }] = files(doc);
	const me = {};
	const typed = new Y.UndoManager(text!, { trackedOrigins: new Set([me]) });
	const all = new Steps(doc, new Map([[id, typed]]));
	return {
		type: (at: number, s: string) => doc.transact(() => text!.insert(at, s), me),
		replace: (find: string, by: string) => {
			const q = query(find);
			const hits = search(files(doc), q)!.flatMap((f) => f.hits);
			const changes = replacing(doc, hits, by, q);
			all.add(() => write(doc, changes), placesIn(changes));
		},
		/** As Ctrl+Z does it. */
		back: () => (all.next(id) ? all.back() : void typed.undo()),
		steps: all
	};
}
test('steps and typing go back in the order they were done', () => {
	const doc = make({ 'a.typ': '', 'b.typ': 'one' });
	const s = steps(doc);
	s.type(0, 'one ');
	s.replace('one', 'two');
	s.type(4, 'more');
	expect(texts(doc)).toEqual({ 'a.typ': 'two more', 'b.typ': 'two' });
	s.back();
	expect(texts(doc)).toEqual({ 'a.typ': 'two ', 'b.typ': 'two' });
	expect(s.back()).toBe('2 places in 2 files');
	expect(texts(doc)).toEqual({ 'a.typ': 'one ', 'b.typ': 'one' });
	s.back();
	expect(texts(doc)).toEqual({ 'a.typ': '', 'b.typ': 'one' });
	expect(s.steps.next('')).toBe(false);
});
test('a step on a step', () => {
	const doc = make({ 'a.typ': 'x x' });
	const s = steps(doc);
	s.replace('x', 'yy');
	s.replace('yy', 'zzz');
	s.back();
	expect(texts(doc)['a.typ']).toBe('yy yy');
	s.back();
	expect(texts(doc)['a.typ']).toBe('x x');
});
