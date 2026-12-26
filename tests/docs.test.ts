import './setup.ts';
import { describe, expect, test } from 'bun:test';
import * as Y from 'yjs';
import { addBlob, addText, addWord, files, words } from '../src/lib/project.ts';
import { db, putBlob } from '../src/lib/server/db.ts';
import {
	append,
	BadUpdate,
	copy,
	create,
	find,
	flushSearch,
	forget,
	hasBlob,
	list,
	listen,
	MissingEdits,
	snapshot,
	state
} from '../src/lib/server/docs.ts';

/** What a browser would have after opening the document. */
function open(id: string) {
	const d = new Y.Doc();
	Y.applyUpdate(d, state(id).update);
	return d;
}
/** The update an edit makes. */
function edit(d: Y.Doc, fn: () => void) {
	const sv = Y.encodeStateVector(d);
	fn();
	return Y.encodeStateAsUpdate(d, sv);
}
const main = (d: Y.Doc) => files(d)[0].text!;
const text = (id: string) => main(open(id)).toString();
const rows = (id: string) =>
	db.query<{ n: number }, [string]>('SELECT count(*) n FROM updates WHERE doc = ?').get(id)!.n;

describe('the log', () => {
	test('a new document has an empty main.typ', () => {
		const id = create('ana', 'Thesis');
		expect(files(open(id)).map((f) => f.path)).toEqual(['main.typ']);
		expect(list('ana').find((d) => d.id === id)).toMatchObject({ title: 'Thesis', role: 'owner' });
		expect(list('ana')[0].main).toBe(files(open(id))[0].id);
	});
	test('the same update twice is stored once', () => {
		const id = create('ana', 'x');
		const d = open(id);
		const u = edit(d, () => main(d).insert(0, 'hello'));
		const seq = append(id, 'ana', u);
		expect(seq).toBe(state(id).seq);
		expect(append(id, 'ana', u)).toBeNull();
		expect(rows(id)).toBe(2);
		expect(text(id)).toBe('hello');
	});
	test('a deletion alone counts as something new', () => {
		const id = create('ana', 'x', (d) => addText(d, 'main.typ', 'hello'));
		const d = open(id);
		expect(
			append(
				id,
				'ana',
				edit(d, () => main(d).delete(0, 2))
			)
		).not.toBeNull();
		expect(text(id)).toBe('llo');
	});
	test('bytes that are no update change nothing', () => {
		const id = create('ana', 'x', (d) => addText(d, 'main.typ', 'hello'));
		for (const bad of [
			new Uint8Array(),
			new Uint8Array([1, 2, 3]),
			new Uint8Array(300).fill(255),
			new TextEncoder().encode('{"a":1}')
		])
			expect(() => append(id, 'ana', bad)).toThrow(BadUpdate);
		expect(text(id)).toBe('hello');
		expect(rows(id)).toBe(1);
	});
	test('an update that builds on unknown edits is refused, not swallowed', () => {
		const id = create('ana', 'x', (d) => addText(d, 'main.typ', 'hello'));
		const d = open(id);
		const lost = edit(d, () => main(d).insert(5, ' you'));
		const next = edit(d, () => main(d).insert(9, ' there'));
		expect(() => append(id, 'ana', next)).toThrow(MissingEdits);
		// a deletion of something the server never saw
		const del = edit(d, () => main(d).delete(6, 3));
		expect(() => append(id, 'ana', del)).toThrow(MissingEdits);
		expect(text(id)).toBe('hello');
		expect(rows(id)).toBe(1);
		// the browser then sends all the server lacks
		append(id, 'ana', Y.encodeStateAsUpdate(d, state(id).sv));
		expect(text(id)).toBe(main(d).toString());
		expect(lost.length).toBeGreaterThan(0);
	});
	test('snapshot and later updates give the same as all updates', () => {
		const id = create('ana', 'x');
		const d = open(id);
		for (let i = 0; i < 20; i++) {
			append(
				id,
				'ana',
				edit(d, () => main(d).insert(i, String(i % 10)))
			);
			if (i === 9) snapshot(id);
			if (i % 7 === 0)
				append(
					id,
					'ana',
					edit(d, () => (main(d).delete(0, 1), main(d).insert(0, 'x')))
				);
		}
		forget(id);
		expect(text(id)).toBe(main(d).toString());
		db.run('DELETE FROM snapshots WHERE doc = ?', [id]);
		forget(id);
		expect(text(id)).toBe(main(d).toString());
		expect(rows(id)).toBe(24);
	});
	test('listeners hear each stored update once, with who sent it', () => {
		const id = create('ana', 'x');
		const d = open(id);
		const heard: [number, string | undefined][] = [];
		const stop = listen(id, (e) => heard.push([e.seq, e.client]));
		const u = edit(d, () => main(d).insert(0, 'a'));
		append(id, 'ana', u, 'tab1');
		append(id, 'ana', u, 'tab1');
		stop();
		append(
			id,
			'ana',
			edit(d, () => main(d).insert(0, 'b'))
		);
		expect(heard).toEqual([[2, 'tab1']]);
	});
	test('an unknown document throws and stores nothing', () => {
		expect(() => state('nope')).toThrow();
		expect(() => append('nope', 'ana', Y.encodeStateAsUpdate(new Y.Doc()))).toThrow();
	});
});

describe('search', () => {
	const add = (user: string, title: string, body: string) =>
		create(user, title, (d) => {
			addText(d, 'main.typ', '= Start');
			addText(d, 'ch/one.typ', body);
		});
	test('words inside files, in titles, with prefixes and umlauts; only own documents', () => {
		const id = add('ben', 'Wärmeleitung', 'The explicit <b>scheme</b> & more');
		add('eva', 'Secret', 'another explicit scheme');
		flushSearch();
		expect(find('ben', 'explic').map((h) => h.id)).toEqual([id]);
		expect(find('ben', 'explic')[0]).toMatchObject({ title: 'Wärmeleitung', path: 'ch/one.typ' });
		expect(find('ben', 'explic')[0].snippet).toContain(
			'<mark>explicit</mark> &lt;b&gt;scheme&lt;/b&gt; &amp; more'
		);
		expect(find('ben', 'warmeleitung').map((h) => h.id)).toEqual([id]);
		expect(find('ben', 'wärme explicit').map((h) => h.id)).toEqual([id]); // title and text
		expect(find('ben', 'explicit nowhere')).toEqual([]);
		expect(find('ben', 'another')).toEqual([]);
	});
	test('signs of the query language are only text', () => {
		for (const q of ['"', 'a"b', '$', '* OR', 'NEAR(', '-x', 'text:x', '  ']) find('ben', q);
		expect(find('ben', '$')).toEqual([]);
	});
	test('follows edits', () => {
		const id = create('ben', 'Notes');
		const d = open(id);
		append(
			id,
			'ben',
			edit(d, () => main(d).insert(0, 'zeppelin'))
		);
		flushSearch();
		expect(find('ben', 'zeppelin')[0].id).toBe(id);
		append(
			id,
			'ben',
			edit(d, () => main(d).delete(0, 8))
		);
		flushSearch();
		expect(find('ben', 'zeppelin')).toEqual([]);
	});
});

describe('after a backup was restored', () => {
	test('a picture that only the browser still names is served again, but nobody else’s', () => {
		const id = create('ana', 'x');
		const other = create('ben', 'y');
		const lost = putBlob(id, new TextEncoder().encode('uploaded after the backup'));
		db.run('DELETE FROM doc_blobs WHERE hash = ?', [lost]);
		const theirs = putBlob(other, new TextEncoder().encode('of ben'));
		const never = 'a'.repeat(64);
		const d = open(id);
		append(
			id,
			'ana',
			edit(d, () => {
				addBlob(d, 'a.png', lost);
				addBlob(d, 'b.png', theirs);
				addBlob(d, 'c.png', never);
			})
		);
		expect([lost, theirs, never].map((h) => hasBlob(id, h))).toEqual([true, false, false]);
	});
});

test('a copy knows the same words', () => {
	const id = create('wo', 'x', (d) => {
		addText(d, 'main.typ', 'x');
		addWord(d, 'Typst');
	});
	expect(words(open(copy('wo', id, 'y')))).toEqual(['Typst']);
});
