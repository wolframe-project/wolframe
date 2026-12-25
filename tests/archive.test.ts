// History and the admin's archive through the routes, with several people signed in.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import * as Y from 'yjs';
import { files } from '../src/lib/project.ts';
import { unzip, zip } from '../src/lib/zip.ts';
import { start, type Server } from './server.ts';

let s: Server;
let id: string;
const json = (method: string, body: unknown = {}): RequestInit => ({
	method,
	body: JSON.stringify(body)
});
const bytes = (files: Record<string, string>) =>
	zip(
		Object.entries(files).map(([path, t]) => ({ path, bytes: new TextEncoder().encode(t) }))
	) as Uint8Array<ArrayBuffer>;
async function put(user: string, title: string, files: Record<string, string>) {
	const r = await s.as(user)(`/api/import?title=${title}`, {
		method: 'POST',
		body: bytes(files),
		headers: { 'content-type': 'application/octet-stream' }
	});
	return ((await r.json()) as { id: string }).id;
}
/** Deletes the first letters. */
async function cut(user: string, doc: string, n: number) {
	const st = (await (await s.as(user)(`/api/doc/${doc}/state`)).json()) as { update: string };
	const d = new Y.Doc();
	Y.applyUpdate(d, Uint8Array.fromBase64(st.update));
	const sv = Y.encodeStateVector(d);
	files(d)[0].text!.delete(0, n);
	const r = await s.as(user)(`/api/doc/${doc}/updates`, {
		method: 'POST',
		body: Y.encodeStateAsUpdate(d, sv) as Uint8Array<ArrayBuffer>,
		headers: { 'content-type': 'application/octet-stream' }
	});
	expect(r.status).toBe(200);
}
beforeAll(async () => {
	s = await start({ ADMIN_GROUP: 'admins' });
	for (const u of ['ann', 'bob', 'rea', 'eve', 'root']) await s.as(u)('/api/doc');
	id = await put('ann', 'Thesis', { 'main.typ': 'SECRET text' });
	await s.as('ann')(`/api/doc/${id}/member/bob`, json('PUT', { role: 'write' }));
	await s.as('ann')(`/api/doc/${id}/member/rea`, json('PUT', { role: 'read' }));
	await cut('bob', id, 7);
}, 60_000);
afterAll(() => s.stop());

describe('history', () => {
	test('for whoever can write, and nobody else', async () => {
		const h = `/api/doc/${id}/history`;
		const all: [string, RequestInit][] = [
			[h, {}],
			[`${h}/1`, {}],
			[`${h}/1/name`, json('PUT', { name: 'First' })],
			[`${h}/back`, json('POST', { seq: 1 })],
			[`${h}/1/name`, json('DELETE')]
		];
		for (const [path, init] of all)
			for (const [user, status] of [
				['ann', 200],
				['bob', 200],
				['rea', 403],
				['eve', 404]
			] as const)
				expect([path, user, (await s.as(user)(path, init)).status]).toEqual([path, user, status]);
		await s.as('ann')(`/api/doc/${id}/member/bob`, json('DELETE'));
		expect((await s.as('bob')(`${h}/1`)).status).toBe(404);
		await s.as('ann')(`/api/doc/${id}/member/bob`, json('PUT', { role: 'write' }));
	});
	test('an earlier version is the document as it was', async () => {
		const r = await s.as('bob')(`/api/doc/${id}/history/1`);
		const d = new Y.Doc();
		Y.applyUpdate(d, new Uint8Array(await r.arrayBuffer()));
		expect(files(d)[0].text!.toString()).toBe('SECRET text');
		for (const bad of ['x', '-1', '1.5', '99'])
			expect((await s.as('ann')(`/api/doc/${id}/history/${bad}`)).status).toBe(404);
	});
	test('names: a line of text, for a version that is there', async () => {
		const name = (seq: number, name: unknown) =>
			s.as('ann')(`/api/doc/${id}/history/${seq}/name`, json('PUT', { name }));
		expect((await name(1, ' ')).status).toBe(400);
		expect((await name(1, 7)).status).toBe(400);
		expect((await name(99, 'x')).status).toBe(404);
		expect((await name(1, ' Handed \n in ')).status).toBe(200);
		const { versions, days } = (await (await s.as('ann')(`/api/doc/${id}/history`)).json()) as {
			versions: { name: string }[];
			days: number | null;
		};
		expect(versions.at(-1)!.name).toBe('Handed in');
		expect(days).toBe(null);
	});
	test('a reader can’t have the old edits from the stream either', async () => {
		const old = await put('ann', 'Old', { 'main.typ': 'SECRET text' });
		await cut('ann', old, 7);
		await s.as('ann')(`/api/doc/${old}/member/rea`, json('PUT', { role: 'read' }));
		const { Database } = await import('bun:sqlite');
		const d = new Database(`${s.dir}/wolframe.db`);
		d.run('PRAGMA busy_timeout = 2000');
		d.run("UPDATE updates SET at = '2026-01-01T00:00:00.000Z' WHERE doc = ?", [old]);
		d.close();
		const head = async (user: string, after: number) => {
			const stop = new AbortController();
			const r = await s.as(user)(`/api/doc/${old}/events?after=${after}`, { signal: stop.signal });
			let got = '';
			const read = r.body!.pipeThrough(new TextDecoderStream()).getReader();
			for (const end = Date.now() + 400; Date.now() < end;) {
				const x = await Promise.race([read.read(), Bun.sleep(150)]);
				if (!x || x.done) break;
				got += x.value;
			}
			stop.abort();
			return got;
		};
		expect(await head('ann', 0)).toContain('id: 1');
		const seen = await head('rea', 0);
		expect(seen).toContain('event: resync');
		expect(seen).not.toContain('data: A');
		const st = (await (await s.as('rea')(`/api/doc/${old}/state`)).json()) as { update: string };
		expect(Buffer.from(st.update, 'base64').includes('SECRET')).toBe(false);
		// nothing missed: no reason to ask again
		expect(await head('rea', 2)).not.toContain('resync');
	});
});

describe('the archive', () => {
	const groups = (g: string) => ({ headers: { 'remote-groups': g } });
	test('only for the group, and only from the proxy', async () => {
		for (const path of ['/api/admin/doc', `/api/admin/doc/${id}/zip`]) {
			expect((await s.as('root')(path, groups('users, admins'))).status).toBe(200);
			for (const g of ['', 'users', 'admin', 'admins2', 'x-admins'])
				expect((await s.as('root')(path, groups(g))).status).toBe(404);
			expect((await s.as(null)(path, groups('admins'))).status).toBe(401);
		}
		// it opens nothing else
		expect((await s.as('root')(`/api/doc/${id}`, groups('admins'))).status).toBe(404);
		expect((await s.as('root')(`/api/doc/${id}/history`, groups('admins'))).status).toBe(404);
		expect((await s.as('root')('/api/admin/doc/none/zip', groups('admins'))).status).toBe(404);
	});
	test('all documents, the trash too; the files as they are now, with own packages', async () => {
		const pack = await put('ann', 'Pack', {
			'typst.toml': '[package]\nname = "sheet"\nversion = "1.0.0"\nentrypoint = "lib.typ"',
			'lib.typ': '#let x = 1'
		});
		const uses = await put('ann', 'Uses', { 'main.typ': '#import "@ann/sheet:1.0.0"' });
		await s.as('ann')(`/api/doc/${uses}`, json('DELETE'));
		const list = (await (await s.as('root')('/api/admin/doc', groups('admins'))).json()) as Record<
			string,
			unknown
		>[];
		expect(list.find((d) => d.id === pack)).toMatchObject({ title: 'Pack', owner: 'ann' });
		expect(list.find((d) => d.id === uses)!.deleted).toBeTruthy();
		const r = await s.as('root')(`/api/admin/doc/${uses}/zip`, groups('admins'));
		const got = unzip(new Uint8Array(await r.arrayBuffer())).map((f) => f.path);
		expect(got.some((p) => p.endsWith('sheet/1.0.0/lib.typ'))).toBe(true);
	});
	test('of a team', async () => {
		const { id: team } = (await (
			await s.as('ann')('/api/team', json('POST', { name: 'Lab', ns: 'lab' }))
		).json()) as { id: string };
		const { id: doc } = (await (
			await s.as('ann')('/api/doc', json('POST', { title: 'T', team }))
		).json()) as { id: string };
		const list = (await (await s.as('root')('/api/admin/doc', groups('admins'))).json()) as Record<
			string,
			unknown
		>[];
		expect(list.find((d) => d.id === doc)).toMatchObject({ ownerName: 'Lab', team: true });
		expect((await s.as('root')(`/api/admin/doc/${doc}/zip`, groups('admins'))).status).toBe(200);
	});
});
test('without ADMIN_GROUP nobody is an admin', async () => {
	for (const env of [{}, { ADMIN_GROUP: '' }] as Record<string, string>[]) {
		const t = await start(env);
		for (const g of ['admins', '', ','])
			expect(
				(await t.as('root')('/api/admin/doc', { headers: { 'remote-groups': g } })).status
			).toBe(404);
		await t.stop();
	}
}, 20_000);
