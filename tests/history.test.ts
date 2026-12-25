import './setup.ts';
import { beforeEach, describe, expect, test } from 'bun:test';
import * as Y from 'yjs';
import { bringBack } from '../src/lib/history.ts';
import { addBlob, addText, files, removeFile, rename, replaceFile } from '../src/lib/project.ts';
import { db } from '../src/lib/server/db.ts';
import { append, create, forget, purge, setDeleted } from '../src/lib/server/docs.ts';
import { markBack, setName, stateAt, versions } from '../src/lib/server/history.ts';

const T0 = Date.parse('2026-12-21T10:00:00.000Z');
const MIN = 60_000;
beforeEach(() => {
	for (const { id } of db.query<{ id: string }, []>('SELECT id FROM documents').all()) forget(id);
	for (const t of ['documents', 'updates', 'marks', 'releases', 'users'])
		db.run(`DELETE FROM ${t}`);
});
/** A document made at T0, and edits by these people at these minutes. */
function doc(fill: (d: Y.Doc) => void = (d) => void addText(d, 'main.typ', 'start')) {
	const id = create('ann', 'T', fill);
	db.run('UPDATE updates SET at = ? WHERE doc = ?', [new Date(T0).toISOString(), id]);
	const edit = (user: string, minute: number, fn: (d: Y.Doc) => void) => {
		const d = stateAt(id, Infinity);
		const sv = Y.encodeStateVector(d);
		d.transact(() => fn(d));
		const seq = append(id, user, Y.encodeStateAsUpdate(d, sv))!;
		db.run('UPDATE updates SET at = ? WHERE doc = ? AND seq = ?', [
			new Date(T0 + minute * MIN).toISOString(),
			id,
			seq
		]);
		return seq;
	};
	return { id, edit };
}
const text = (d: Y.Doc, path = 'main.typ') => files(d).find((f) => f.path === path)!;
const type = (s: string) => (d: Y.Doc) => text(d).text!.insert(0, s);
const shown = (id: string) =>
	versions(id).map((v) => [v.seq, v.people.map((p) => p.user).join(), v.files.map((f) => f.path)]);

describe('versions', () => {
	test('what is made at first is one; a pause of ten minutes begins another', () => {
		const { id, edit } = doc();
		edit('ann', 1, type('a'));
		edit('bob', 10.9, type('b'));
		edit('ann', 21, type('c'));
		// the newest first
		expect(shown(id)).toEqual([
			[4, 'ann', ['main.typ']],
			[3, 'ann,bob', ['main.typ']],
			[1, 'ann', ['main.typ']]
		]);
	});
	test('an hour without a pause is one, then another begins', () => {
		const { id, edit } = doc();
		for (let m = 1; m <= 66; m += 5) edit('ann', m, type('x'));
		expect(versions(id).map((v) => v.seq)).toEqual([15, 14, 1]);
	});
	test('a name ends one; it can be changed and taken away', () => {
		const { id, edit } = doc();
		const seq = edit('ann', 1, type('a'));
		edit('ann', 2, type('b'));
		expect(versions(id).length).toBe(2);
		setName('bob', id, seq, 'Handed in');
		setName('bob', id, seq, 'Sent');
		expect(versions(id).map((v) => [v.seq, v.name])).toEqual([
			[3, null],
			[2, 'Sent'],
			[1, null]
		]);
		setName('bob', id, seq, null);
		expect(versions(id).length).toBe(2);
		expect(() => setName('bob', id, 99, 'x')).toThrow();
	});
	test('a release ends one and is named there', () => {
		const { id, edit } = doc();
		const seq = edit('ann', 1, type('a'));
		edit('ann', 2, type('b'));
		db.run(
			"INSERT INTO releases (name, version, by, at, blob, doc, seq) VALUES ('ann/p', '1.0.0', 'ann', '', '', ?, ?)",
			[id, seq]
		);
		expect(versions(id).map((v) => v.released)).toEqual([[], ['1.0.0'], []]);
	});
	test('what happened to each file', () => {
		const { id, edit } = doc((d) => {
			for (const p of ['main.typ', 'gone.typ', 'old.typ', 'same.typ']) addText(d, p, p);
			addBlob(d, 'a.png', 'a'.repeat(64));
		});
		edit('ann', 1, (d) => {
			type('x')(d);
			removeFile(d, text(d, 'gone.typ').id);
			rename(d, text(d, 'old.typ').id, 'b/new.typ');
			replaceFile(d, text(d, 'a.png').id, { blob: 'b'.repeat(64) });
			addText(d, 'extra.typ', '');
			const s = text(d, 'same.typ').text!;
			s.insert(0, 'yy');
			s.delete(0, 2);
		});
		expect(versions(id)[0].files.map(({ path, kind, was }) => [path, kind, was])).toEqual([
			['a.png', 'replaced', undefined],
			['b/new.typ', 'renamed', 'old.typ'],
			['extra.typ', 'new', undefined],
			['gone.typ', 'deleted', undefined],
			['main.typ', 'changed', undefined]
		]);
	});
	test('one in which nothing remained different isn’t listed, unless it has a name', () => {
		const { id, edit } = doc();
		edit('ann', 1, type('a'));
		const seq = edit('ann', 2, (d) => text(d).text!.delete(0, 1));
		expect(versions(id).map((v) => v.seq)).toEqual([1]);
		setName('ann', id, seq, 'Here');
		expect(versions(id).map((v) => v.seq)).toEqual([seq, 1]);
	});
	test('going back: the state right before is a version of its own', () => {
		const { id, edit } = doc();
		const before = edit('ann', 1, type('a'));
		markBack('bob', id, 1);
		edit('bob', 2, (d) => text(d).text!.delete(0, 1));
		const [now, was] = versions(id);
		expect(now.back).toMatchObject({ seq: 1, at: new Date(T0).toISOString() });
		expect([was.seq, was.back]).toEqual([before, null]);
	});
	test('names of people as they are shown; nothing is left after the purge', () => {
		const { id } = doc();
		db.run("INSERT INTO users (name, display, seen) VALUES ('ann', 'Ann B', '')");
		setName('ann', id, 1, 'x');
		expect(versions(id)[0].people).toEqual([{ user: 'ann', display: 'Ann B' }]);
		setDeleted(id, '2020-01-01T00:00:00.000Z');
		purge();
		expect(db.query('SELECT 1 FROM marks').all()).toEqual([]);
	});
	test('a long one takes less than a second', () => {
		const { id } = doc();
		const d = stateAt(id, Infinity);
		const put = db.prepare('INSERT INTO updates (doc, seq, user, at, data) VALUES (?,?,?,?,?)');
		let seq = 1;
		d.on('update', (u: Uint8Array) =>
			put.run(id, ++seq, 'ann', new Date(T0 + seq * 6000).toISOString(), u)
		);
		db.transaction(() => {
			for (let i = 0; i < 40_000; i++) text(d).text!.insert(i, 'abc');
		})();
		const from = performance.now();
		expect(versions(id).length).toBeGreaterThan(60);
		expect(performance.now() - from).toBeLessThan(1000);
	}, 30_000);
});

test('the document at every edit is what it was', () => {
	const { id, edit } = doc();
	const was = ['start'];
	for (let i = 1; i < 30; i++) {
		edit('ann', i, (d) => {
			const t = text(d).text!;
			if (i % 3) t.insert(i % t.length, `w${i}`);
			else t.delete(0, 2);
			was.push(t.toString());
		});
	}
	was.forEach((s, i) => expect(text(stateAt(id, i + 1)).text!.toString()).toBe(s));
	expect(files(stateAt(id, 0))).toEqual([]);
});

describe('bringing back', () => {
	const clone = (d: Y.Doc) => {
		const c = new Y.Doc();
		Y.applyUpdate(c, Y.encodeStateAsUpdate(d));
		return c;
	};
	const all = (d: Y.Doc) =>
		files(d).map(({ id, path, text, blob }) => ({ id, path, is: text?.toString() ?? blob }));
	function two() {
		const old = new Y.Doc();
		addText(old, 'main.typ', 'One two three. 😀 Four.');
		addText(old, 'gone.typ', 'gone');
		addText(old, 'name.typ', 'name');
		addBlob(old, 'a.png', 'a'.repeat(64));
		const now = clone(old);
		text(now).text!.insert(3, ' and a half');
		removeFile(now, text(now, 'gone.typ').id);
		rename(now, text(now, 'name.typ').id, 'other.typ');
		replaceFile(now, text(now, 'a.png').id, { blob: 'b'.repeat(64) });
		addText(now, 'new.typ', 'new');
		return { old, now };
	}
	test('everything, with the same ids; and undone', () => {
		const { old, now } = two();
		const before = all(now);
		const undo = bringBack(now, old);
		expect(all(now)).toEqual(all(old));
		undo();
		expect(all(now)).toEqual(before);
	});
	test('one file only, also one that is gone, or that was not there yet', () => {
		const { old, now } = two();
		bringBack(now, old, [text(old, 'gone.typ').id, text(now, 'new.typ').id]);
		expect(files(now).map((f) => f.path)).toEqual(['a.png', 'gone.typ', 'main.typ', 'other.typ']);
		expect(text(now).text!.toString()).toContain('half');
	});
	test('only what differs is touched: a cursor stays, and what somebody types meanwhile', () => {
		const { old, now } = two();
		const other = clone(now);
		const at = Y.createRelativePositionFromTypeIndex(text(now).text!, 25);
		const near = text(now).text!.toString().slice(25);
		bringBack(now, old);
		text(other).text!.insert(text(other).text!.length, ' Five.');
		Y.applyUpdate(now, Y.encodeStateAsUpdate(other));
		const i = Y.createAbsolutePositionFromRelativePosition(at, now)!.index;
		expect(text(now).text!.toString().slice(i)).toBe(`${near} Five.`);
		expect(text(now).text!.toString()).toBe('One two three. 😀 Four. Five.');
	});
	test('emoji that share a half stay whole', () => {
		const old = new Y.Doc();
		addText(old, 'main.typ', 'a😀b😂c');
		const now = clone(old);
		replaceFile(now, text(now).id, { text: 'a😃b😅c' });
		bringBack(now, old);
		expect(text(now).text!.toString()).toBe('a😀b😂c');
	});
	test('a text that is a picture now', () => {
		const old = new Y.Doc();
		const id = addText(old, 'x', 'text');
		const now = clone(old);
		replaceFile(now, id, { blob: 'c'.repeat(64) });
		bringBack(now, old);
		expect(all(now)).toEqual(all(old));
	});
});
