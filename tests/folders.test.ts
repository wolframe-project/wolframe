import './setup.ts';
import { expect, test } from 'bun:test';
import { db } from '../src/lib/server/db.ts';
import { copy, create, list, purge, setDeleted } from '../src/lib/server/docs.ts';
import {
	addFolder,
	changeFolder,
	folders,
	place,
	removeFolder,
	setPicture,
	picture
} from '../src/lib/server/folders.ts';

const at = (user: string, doc: string) => list(user).find((d) => d.id === doc)?.folder;
const names = (user: string) =>
	folders(user)
		.map((f) => f.name)
		.sort();

test('folders in folders, renamed and moved', () => {
	const a = addFolder('ana', 'Uni', null)!;
	const b = addFolder('ana', 'Numerics', a)!;
	expect(folders('ana')).toContainEqual({ id: b, name: 'Numerics', parent: a });
	expect(changeFolder('ana', b, { name: 'Analysis' })).toBe(true);
	expect(changeFolder('ana', b, { parent: null })).toBe(true);
	expect(folders('ana')).toContainEqual({ id: b, name: 'Analysis', parent: null });
});
test('a folder never goes into itself or what it holds', () => {
	const a = addFolder('cyc', 'a', null)!;
	const b = addFolder('cyc', 'b', a)!;
	const c = addFolder('cyc', 'c', b)!;
	for (const parent of [a, b, c]) expect(changeFolder('cyc', a, { parent })).toBe(false);
	expect(folders('cyc').find((f) => f.id === a)?.parent).toBeNull();
});
test("another user's folders can't be seen, used or changed", () => {
	const mine = addFolder('eva', 'Mine', null)!;
	const doc = create('tom', 'T');
	expect(names('tom')).toEqual([]);
	expect(addFolder('tom', 'x', mine)).toBeNull();
	expect(changeFolder('tom', mine, { name: 'x' })).toBe(false);
	expect(removeFolder('tom', mine)).toBe(false);
	expect(place('tom', doc, mine)).toBe(false);
	expect(at('tom', doc)).toBeNull();
	expect(names('eva')).toEqual(['Mine']);
});
test('each user puts a shared document where they like', () => {
	const doc = create('own', 'Shared');
	db.run("INSERT INTO members (doc, user, role) VALUES (?, 'guest', 'read')", [doc]);
	const [f, g] = [addFolder('own', 'A', null)!, addFolder('guest', 'B', null)!];
	place('own', doc, f);
	place('guest', doc, g);
	expect([at('own', doc), at('guest', doc)]).toEqual([f, g]);
	place('own', doc, null);
	expect([at('own', doc), at('guest', doc)]).toEqual([null, g]);
});
test('deleting a folder deletes nothing in it: all of it moves up', () => {
	const a = addFolder('del', 'a', null)!;
	const b = addFolder('del', 'b', a)!;
	const c = addFolder('del', 'c', b)!;
	const doc = create('del', 'T');
	place('del', doc, b);
	expect(removeFolder('del', b)).toBe(true);
	expect(at('del', doc)).toBe(a);
	expect(folders('del').find((f) => f.id === c)?.parent).toBe(a);
	removeFolder('del', a);
	expect(at('del', doc)).toBeNull();
	expect(list('del')).toHaveLength(1);
});
test('the picture: kept, copied along, gone with the document', () => {
	const webp = new Uint8Array([...new TextEncoder().encode('RIFF1234WEBPVP8 '), 1, 2]);
	const doc = create('pic', 'T');
	expect(list('pic')[0].picture).toBeNull();
	expect(setPicture(doc, new TextEncoder().encode('<svg onload="x"/>'))).toBe(false);
	expect(setPicture(doc, webp)).toBe(true);
	expect(picture(doc)).toEqual({ type: 'image/webp', data: webp });
	expect(list('pic')[0].picture).toBeString();
	const other = copy('pic', doc, 'T2');
	expect(picture(other)?.data).toEqual(webp);
	const f = addFolder('pic', 'F', null);
	place('pic', doc, f);
	setDeleted(doc, new Date(Date.now() - 31 * 86_400_000).toISOString());
	purge();
	expect(picture(doc)).toBeNull();
	expect(db.query('SELECT * FROM placed WHERE doc = ?').all(doc)).toEqual([]);
});
