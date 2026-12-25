import './setup.ts';
import { beforeEach, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import * as Y from 'yjs';
import { addBlob, addText, files, removeFile, replaceFile } from '../src/lib/project.ts';
import { backup, blobPath, cleanBlobs, db, putBlob } from '../src/lib/server/db.ts';
import {
	append,
	catchUpManifests,
	copy,
	create,
	forget,
	list,
	purge,
	setDeleted,
	state
} from '../src/lib/server/docs.ts';
import { isName } from '../src/lib/package.ts';
import { namespaceOf } from '../src/lib/server/namespace.ts';
import {
	archive,
	ownFiles,
	ownPackages,
	release as freeze,
	status
} from '../src/lib/server/own.ts';
import { Refused } from '../src/lib/server/access.ts';

beforeEach(() => {
	for (const { id } of db.query<{ id: string }, []>('SELECT id FROM documents').all()) forget(id);
	for (const t of [
		...['documents', 'updates', 'members', 'manifests', 'packages', 'releases'],
		'namespaces'
	])
		db.run(`DELETE FROM ${t}`);
});

const toml = (name: string, version: string, more = '') =>
	`[package]\nname = "${name}"\nversion = "${version}"\nentrypoint = "lib.typ"\n${more}`;
const pack = (user: string, name = 'sheet', version = '1.0.0', lib = '#let x = 1', more = '') =>
	create(user, `Doc ${name}`, (d) => {
		addText(d, 'typst.toml', toml(name, version, more));
		addText(d, 'lib.typ', lib);
	});
function change(id: string, fn: (d: Y.Doc) => void) {
	const d = new Y.Doc();
	Y.applyUpdate(d, state(id).update);
	const sv = Y.encodeStateVector(d);
	fn(d);
	append(id, 'x', Y.encodeStateAsUpdate(d, sv));
}
const put = (id: string, path: string, text: string) =>
	change(id, (d) => replaceFile(d, files(d).find((f) => f.path === path)!.id, { text }));
const share = (id: string, user: string, role = 'read') =>
	db.run('INSERT INTO members (doc, user, role) VALUES (?, ?, ?)', [id, user, role]);
/** For everybody; where a package may be used is in reach.test.ts. */
const release = (user: string, id: string, version: string) =>
	freeze(user, id, version, { who: 'public', teams: [] });
/** What this user gets for `@<ns>/<name>:<version>`: the text of lib.typ, null = nothing. */
async function lib(user: string, version = '1.0.0', name = 'sheet', ns = 'ann') {
	const all = await ownFiles(user, `${ns}/${name}`, version);
	const f = all?.find((f) => f.path === 'lib.typ');
	return f ? new TextDecoder().decode(f.bytes) : null;
}
const refused = async (p: Promise<unknown>) => {
	const e = await p.then(
		() => null,
		(e) => e
	);
	expect(e).toBeInstanceOf(Refused);
	return (e as Error).message;
};
const live = async (user: string, name = 'ann/sheet', version = '1.0.0') =>
	(await archive(user, name, version))?.live ?? null;

test('a working copy: for those who can open the document, as it is now', async () => {
	const id = pack('ann');
	share(id, 'bob');
	expect(await lib('ann')).toBe('#let x = 1');
	expect(await lib('bob')).toBe('#let x = 1');
	expect(await lib('eve')).toBeNull();
	expect(await lib('ann', '1.0.1')).toBeNull();
	const before = await live('ann');
	expect(before).toBeString();
	put(id, 'lib.typ', '#let x = 2');
	expect(await lib('bob')).toBe('#let x = 2');
	expect(await live('ann')).not.toBe(before);
});
test('in the trash a working copy still works, and says until when', async () => {
	const id = pack('ann');
	share(id, 'bob');
	const before = await live('bob');
	expect(archive('ann', 'ann/sheet', '1.0.0')!.trash).toBeNull();
	setDeleted(id, '2026-12-24T10:00:00.000Z');
	const until = '2027-01-23T10:00:00.000Z';
	expect([await lib('ann'), await lib('bob'), await lib('eve')]).toEqual([
		'#let x = 1',
		'#let x = 1',
		null
	]);
	// only the owner can bring it back
	expect(archive('ann', 'ann/sheet', '1.0.0')!.trash).toEqual({ until, doc: id });
	expect(archive('bob', 'ann/sheet', '1.0.0')!.trash).toEqual({ until, doc: null });
	expect(await live('bob')).not.toBe(before); // open documents notice
	// nobody is led to it, and one that isn't in the trash comes first
	expect(ownPackages('ann')).toMatchObject([{ trashed: true, doc: id }]);
	expect(ownPackages('bob')).toMatchObject([{ trashed: true, doc: null }]);
	pack('ann', 'sheet', '1.0.0', 'new');
	expect(await lib('ann')).toBe('new');
	expect(ownPackages('ann')).toMatchObject([{ trashed: false }]);
	setDeleted(id, new Date(Date.now() - 31 * 86_400_000).toISOString());
	purge();
	expect(await lib('bob')).toBeNull();
});
test('a released version has no warning when its document is in the trash', async () => {
	const id = pack('ann');
	await release('ann', id, '1.0.0');
	setDeleted(id, new Date().toISOString());
	expect(archive('eve', 'ann/sheet', '1.0.0')!.trash).toBeNull();
	expect(ownPackages('ann')).toMatchObject([{ released: true, trashed: false }]);
});
test('the version counts as soon as it is changed', async () => {
	const id = pack('ann');
	put(id, 'typst.toml', toml('sheet', '1.1.0'));
	expect([await lib('ann'), await lib('ann', '1.1.0')]).toEqual([null, '#let x = 1']);
	put(id, 'typst.toml', '[package');
	expect(await lib('ann', '1.1.0')).toBeNull();
	change(id, (d) => removeFile(d, files(d).find((f) => f.path === 'typst.toml')!.id));
	expect(list('ann')[0].package).toBe(0);
});
test('a release is for everyone and never changes', async () => {
	const id = pack('ann');
	const wrong = await refused(release('ann', id, '0.9.0'));
	expect(wrong).toMatch(/1\.0\.0/);
	await release('ann', id, '1.0.0');
	put(id, 'lib.typ', '#let x = 2');
	for (const u of ['ann', 'eve']) expect(await lib(u)).toBe('#let x = 1');
	expect(await live('eve')).toBeNull();
	expect(await refused(release('ann', id, '1.0.0'))).toMatch(/released already/);
	expect(await lib('ann')).toBe('#let x = 1');
});
test('two releases of one version at the same moment: one wins', async () => {
	const id = pack('ann');
	const r = await Promise.allSettled([release('ann', id, '1.0.0'), release('ann', id, '1.0.0')]);
	expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
	expect(db.query('SELECT count(*) n FROM releases').get()).toEqual({ n: 1 });
});
test('only the owner releases, and not from the trash', async () => {
	const id = pack('ann');
	share(id, 'bob', 'write');
	expect(await refused(release('bob', id, '1.0.0'))).toMatch(/owner/);
	setDeleted(id, new Date().toISOString());
	expect(await refused(release('ann', id, '1.0.0'))).toMatch(/trash/);
});
test('a broken manifest, or a picture that is not here yet: refused, nothing kept', async () => {
	const id = pack('ann');
	put(id, 'typst.toml', toml('Sheet!', '1.0.0'));
	expect(await refused(release('ann', id, '1.0.0'))).toMatch(/name/);
	put(id, 'typst.toml', toml('sheet', '1.0.0'));
	change(id, (d) => addBlob(d, 'img/a.png', 'a'.repeat(64)));
	expect(await refused(release('ann', id, '1.0.0'))).toMatch(/img\/a\.png/);
	expect(db.query('SELECT name FROM packages').all()).toEqual([]);
	expect(await refused(release('ann', create('ann', 'Plain'), '1.0.0'))).toMatch(/not a package/);
});
test('a name belongs to the document that released it first, but others can have it too', async () => {
	const id = pack('ann');
	await release('ann', id, '1.0.0');
	const same = pack('ann', 'sheet', '2.0.0');
	share(same, 'bob');
	expect(await refused(release('ann', same, '2.0.0'))).toMatch(/“Doc sheet”/);
	// what is made under the name in another document isn't found
	expect(await lib('ann', '2.0.0')).toBeNull();
	expect((await status('ann', same))!.taken).toEqual({ title: 'Doc sheet' });
	expect((await status('bob', same))!.taken).toEqual({ title: null });
	expect((await status('ann', id))!.taken).toBeNull();
	// everybody has names of their own
	const eve = pack('eve', 'sheet', '1.0.0', 'of eve');
	await release('eve', eve, '1.0.0');
	expect([await lib('bob'), await lib('bob', '1.0.0', 'sheet', 'eve')]).toEqual([
		'#let x = 1',
		'of eve'
	]);
	expect((await status('eve', eve))!).toMatchObject({ ns: 'eve', taken: null });
	expect((await status('eve', eve))!.releases).toMatchObject([{ name: 'eve/sheet' }]);
});
test('the name of a user as Typst can read it', () => {
	const all = ['markus', 'Anna.B', 'anna-b', 'Jörg Müller', '1st', '42', 'preview', 'local'];
	expect(all.map(namespaceOf)).toEqual([
		...['markus', 'anna-b', 'anna-b-2', 'jorg-muller', 'st', 'user', 'preview-2', 'local-2']
	]);
	// for good
	expect(['anna-b', 'Anna.B'].map(namespaceOf)).toEqual(['anna-b-2', 'anna-b']);
	expect(isName(namespaceOf('x'.repeat(200)))).toBe(true);
	expect(isName(namespaceOf('x'.repeat(201)))).toBe(true);
});
test('before the first release the older of two documents counts', async () => {
	const old = pack('ann', 'sheet', '1.0.0', 'old');
	const young = copy('ann', old, 'Copy');
	put(young, 'lib.typ', 'young');
	expect(await lib('ann')).toBe('old');
	setDeleted(old, new Date().toISOString());
	expect(await lib('ann')).toBe('young');
	// somebody else's older one doesn't hide mine
	pack('eve', 'mine', '1.0.0', 'eve');
	pack('ann', 'mine', '1.0.0', 'ann');
	expect(await lib('ann', '1.0.0', 'mine')).toBe('ann');
	expect(await lib('ann', '1.0.0', 'mine', 'eve')).toBeNull();
});
test('releases outlive their document, and its owner goes on with the name', async () => {
	const id = pack('ann');
	const png = new Uint8Array([1, 2, 3]);
	const hash = putBlob(id, png);
	change(id, (d) => addBlob(d, 'a.png', hash));
	const kept = await release('ann', id, '1.0.0');
	setDeleted(id, new Date(Date.now() - 31 * 86_400_000).toISOString());
	purge();
	expect(db.query('SELECT * FROM manifests').all()).toEqual([]);
	backup();
	cleanBlobs();
	expect(existsSync(blobPath(kept.blob))).toBe(true);
	const all = (await ownFiles('eve', 'ann/sheet', '1.0.0'))!;
	expect(all.find((f) => f.path === 'a.png')!.bytes).toEqual(png);
	const next = pack('ann', 'sheet', '1.1.0', 'next');
	expect(await lib('ann', '1.1.0')).toBe('next');
	await release('ann', next, '1.1.0');
	expect(await lib('eve', '1.1.0')).toBe('next');
	expect((await status('ann', next))!.releases.map((r) => r.version)).toEqual(['1.1.0', '1.0.0']);
});
test('what the release dialog needs', async () => {
	expect(await status('ann', create('ann', 'Plain'))).toBeNull();
	const id = pack('ann', 'sheet', '0.9.0');
	expect(await status('ann', id)).toMatchObject({
		name: 'sheet',
		version: '0.9.0',
		fault: null,
		releases: [],
		changed: false
	});
	await release('ann', id, '0.9.0');
	put(id, 'typst.toml', toml('sheet', '0.10.0'));
	expect((await status('ann', id))!.changed).toBe(true);
	await release('ann', id, '0.10.0');
	let s = (await status('ann', id))!;
	expect([s.changed, s.releases.map((r) => r.version)]).toEqual([false, ['0.10.0', '0.9.0']]);
	put(id, 'lib.typ', '#let x = 2');
	expect((await status('ann', id))!.changed).toBe(true);
	put(id, 'lib.typ', '#let x = 1');
	expect((await status('ann', id))!.changed).toBe(false);
	put(id, 'typst.toml', 'x y');
	s = (await status('ann', id))!;
	expect(s.fault).toMatch(/line 1/);
	expect(s.releases).toHaveLength(2);
});
test('the list: releases for all, working copies for those who can open them', async () => {
	const t = 'description = "Sheets"\n[template]\npath = "t"\nentrypoint = "main.typ"\n';
	const id = pack('ann', 'sheet', '1.0.0', '', t);
	change(id, (d) => addText(d, 't/main.typ', 'T'));
	await release('ann', id, '1.0.0');
	put(id, 'typst.toml', toml('sheet', '1.1.0'));
	pack('ann', 'secret');
	const one = {
		ns: 'ann',
		trashed: false,
		name: 'sheet',
		description: 'Sheets',
		template: true,
		picture: null
	};
	expect(ownPackages('eve')).toEqual([{ ...one, version: '1.0.0', released: true, doc: null }]);
	expect(ownPackages('ann')).toEqual([
		{
			ns: 'ann',
			trashed: false,
			name: 'secret',
			version: '1.0.0',
			released: false,
			description: '',
			template: false,
			doc: expect.any(String),
			picture: null
		},
		{
			ns: 'ann',
			trashed: false,
			name: 'sheet',
			version: '1.1.0',
			released: false,
			description: '',
			template: false,
			doc: id,
			picture: null
		},
		{ ...one, version: '1.0.0', released: true, doc: id }
	]);
});
test('packages from before this round are found', async () => {
	pack('ann');
	db.run('DELETE FROM manifests');
	db.run('DELETE FROM namespaces');
	db.run('PRAGMA user_version = 1');
	expect(await lib('ann')).toBeNull();
	catchUpManifests();
	expect(await lib('ann')).toBe('#let x = 1');
	db.run('DELETE FROM manifests');
	catchUpManifests();
	expect(await lib('ann')).toBeNull(); // once
});
test('another document gets the name while a release is still being packed', async () => {
	const [one, two] = [pack('ann'), pack('ann', 'sheet', '2.0.0')];
	const slow = release('ann', two, '2.0.0');
	// what a faster release would have written, and a change that makes the check pass again
	db.run('INSERT INTO packages (name, doc) VALUES (?, ?)', ['ann/sheet', one]);
	put(two, 'typst.toml', toml('other', '2.0.0'));
	await refused(slow);
	expect(db.query('SELECT doc FROM packages WHERE name = ?').get('ann/sheet')).toEqual({
		doc: one
	});
	expect(db.query('SELECT count(*) n FROM releases').get()).toEqual({ n: 0 });
});
