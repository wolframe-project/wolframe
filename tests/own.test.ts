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
import { archive, ownFiles, ownPackages, release, Refused, status } from '../src/lib/server/own.ts';

beforeEach(() => {
	for (const { id } of db.query<{ id: string }, []>('SELECT id FROM documents').all()) forget(id);
	for (const t of ['documents', 'updates', 'members', 'manifests', 'packages', 'releases'])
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
/** What this user gets for `@wolframe/<name>:<version>`: the text of lib.typ, null = nothing. */
async function lib(user: string, version = '1.0.0', name = 'sheet') {
	const all = await ownFiles(user, name, version);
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
const live = async (user: string, name = 'sheet', version = '1.0.0') =>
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
	setDeleted(id, new Date().toISOString());
	expect([await lib('ann'), await lib('bob')]).toEqual([null, null]);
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
test('a name belongs to the document that released it first', async () => {
	const id = pack('ann');
	await release('ann', id, '1.0.0');
	const same = pack('ann', 'sheet', '2.0.0');
	expect(await refused(release('ann', same, '2.0.0'))).toMatch(/“Doc sheet”/);
	const eve = pack('eve', 'sheet', '3.0.0');
	const told = await refused(release('eve', eve, '3.0.0'));
	expect(told).toMatch(/taken/);
	expect(told).not.toMatch(/Doc sheet/);
	// what others make under the name isn't found, not even by themselves
	expect(await lib('ann', '2.0.0')).toBeNull();
	expect(await lib('eve', '3.0.0')).toBeNull();
	expect((await status('eve', eve))!.taken).toEqual({ title: null });
	expect((await status('ann', same))!.taken).toEqual({ title: 'Doc sheet' });
	expect((await status('ann', id))!.taken).toBeNull();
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
});
test('releases outlive their document, and only who made them goes on with the name', async () => {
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
	const all = (await ownFiles('eve', 'sheet', '1.0.0'))!;
	expect(all.find((f) => f.path === 'a.png')!.bytes).toEqual(png);
	expect(await refused(release('eve', pack('eve', 'sheet', '2.0.0'), '2.0.0'))).toMatch(/taken/);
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
	const one = { name: 'sheet', description: 'Sheets', template: true, picture: null };
	expect(ownPackages('eve')).toEqual([{ ...one, version: '1.0.0', released: true, doc: null }]);
	expect(ownPackages('ann')).toEqual([
		{
			name: 'secret',
			version: '1.0.0',
			released: false,
			description: '',
			template: false,
			doc: expect.any(String),
			picture: null
		},
		{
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
	db.run('PRAGMA user_version = 0');
	expect(await lib('ann')).toBeNull();
	catchUpManifests();
	expect(await lib('ann')).toBe('#let x = 1');
	db.run('DELETE FROM manifests');
	catchUpManifests();
	expect(await lib('ann')).toBeNull(); // once
});
test('somebody else gets the name while a release is still being packed', async () => {
	const [ann, eve] = [pack('ann'), pack('eve', 'sheet', '2.0.0')];
	const slow = release('eve', eve, '2.0.0');
	// what a faster release would have written, and a change that makes the check pass again
	db.run('INSERT INTO packages (name, doc) VALUES (?, ?)', ['sheet', ann]);
	put(eve, 'typst.toml', toml('other', '2.0.0'));
	await refused(slow);
	expect(db.query('SELECT doc FROM packages WHERE name = ?').get('sheet')).toEqual({ doc: ann });
	expect(db.query('SELECT count(*) n FROM releases').get()).toEqual({ n: 0 });
});
