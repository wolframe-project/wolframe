import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { join } from 'node:path';
import { zip } from '../src/lib/zip.ts';
import { start, type Server } from './server.ts';

const TOKEN = 'x'.repeat(32);
let s: Server;
const id: Record<string, string> = {};
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);

const bearer = (token: string) => ({ headers: { authorization: `Bearer ${token}` } });
const ask = (path: string, token = TOKEN) => fetch(s.url + path, bearer(token));

async function make(user: string, title: string, text = '') {
	const bytes = zip([{ path: 'main.typ', bytes: new TextEncoder().encode(text) }]);
	const r = await s.as(user)(`/api/import?title=${encodeURIComponent(title)}`, {
		method: 'POST',
		body: bytes as Uint8Array<ArrayBuffer>,
		headers: { 'content-type': 'application/octet-stream' }
	});
	expect(r.status).toBe(200);
	await Bun.sleep(5); // a later time of the last edit for the next one
	return ((await r.json()) as { id: string }).id;
}

beforeAll(async () => {
	s = await start({ API_TOKEN: TOKEN });
	id.thesis = await make('ana', 'Thesis', 'All <b>marmots</b> sleep.');
	id.trash = await make('ana', 'Old marmots', 'marmots');
	id.read = await make('ben', 'Read this', 'shared marmots');
	id.write = await make('ben', 'Write here');
	id.secret = await make('ben', 'Secret marmots', 'marmots');
	await s.as('new')('/api/doc');
	for (const [user, doc] of [
		['ana', id.thesis],
		['ana', id.trash],
		['ben', id.read],
		['ben', id.secret]
	])
		expect((await s.as(user)(`/api/doc/${doc}/picture`, { method: 'PUT', body: PNG })).status).toBe(
			200
		);
	await s.as('ana')(`/api/doc/${id.trash}`, { method: 'DELETE' });
	const d = new Database(join(s.dir, 'wolframe.db'));
	d.run('PRAGMA busy_timeout = 2000');
	for (const role of ['read', 'write'])
		d.run('INSERT INTO members (doc, user, role) VALUES (?, ?, ?)', [id[role], 'ana', role]);
	d.close();
	await Bun.sleep(2500); // the search text is written after 2 s
}, 60_000);
afterAll(() => s.stop());

describe('the token', () => {
	const paths = [
		'/api/list?user=ana',
		'/api/search?user=ana&q=marmots',
		'/api/picture?user=ana&id=x',
		'/api/%6cist?user=ana'
	];
	test('missing or wrong: 401, also for somebody signed in', async () => {
		for (const p of paths) {
			expect((await fetch(s.url + p)).status).toBe(401);
			for (const wrong of ['', 'x', 'y'.repeat(32), `${TOKEN}x`])
				expect((await ask(p, wrong)).status).toBe(401);
			expect((await s.as('ana')(p)).status).toBe(401);
		}
	});
	test('opens nothing else, and only reads', async () => {
		for (const p of ['/', '/api/doc', `/d/${id.thesis}`, `/api/doc/${id.thesis}/zip`])
			expect((await ask(p)).status).toBe(401);
		for (const p of paths) {
			const r = await fetch(s.url + p, {
				method: 'POST',
				body: '{}',
				headers: { ...bearer(TOKEN).headers, 'content-type': 'application/json' }
			});
			expect(r.status).toBe(405);
		}
	});
	test('not set: the routes are not there', async () => {
		const other = await start();
		try {
			for (const p of paths)
				for (const token of ['', 'undefined', TOKEN])
					expect((await fetch(other.url + p, bearer(token))).status).toBe(404);
		} finally {
			await other.stop();
		}
	});
});

describe('GET /api/list', () => {
	test('what the user can open, the last edited first', async () => {
		const r = await ask('/api/list?user=ana');
		expect(r.status).toBe(200);
		const docs = (await r.json()) as Record<string, string>[];
		expect(docs.map((d) => d.id)).toEqual([id.write, id.read, id.thesis]);
		expect(docs[2]).toEqual({
			id: id.thesis,
			title: 'Thesis',
			path: `/d/${id.thesis}`,
			edited: expect.stringMatching(/^\d{4}-.*Z$/),
			picture: expect.stringMatching(/^\d{4}-.*Z$/)
		});
		expect(docs[0].picture).toBeNull();
	});
	test('nobody named: 400; somebody never seen: 404; without documents: an empty list', async () => {
		for (const p of ['/api/list?', '/api/search?q=x&']) {
			expect((await ask(p)).status).toBe(400);
			expect((await ask(`${p}user=anna`)).status).toBe(404);
			const r = await ask(`${p}user=new`);
			expect([r.status, await r.json()]).toEqual([200, []]);
		}
	});
});

describe('GET /api/search', () => {
	const hits = async (q: string) =>
		(await (await ask(`/api/search?user=ana&q=${q}`)).json()) as Record<string, string>[];
	test("text and title, never somebody else's or the trash", async () => {
		expect((await hits('marmots')).map((h) => h.id)).toEqual([id.read, id.thesis]);
		expect((await hits('thesis')).map((h) => h.id)).toEqual([id.thesis]);
		expect(await hits('')).toEqual([]);
	});
	test('the snippet is plain text with marks', async () => {
		const [h] = await hits('sleep');
		expect(h).toEqual({
			id: id.thesis,
			title: 'Thesis',
			path: `/d/${id.thesis}`,
			edited: expect.any(String),
			picture: expect.any(String),
			snippet: 'All <b>marmots</b> \u0001sleep\u0002.'
		});
	});
});

test('GET /api/picture: only of what the list shows', async () => {
	const pic = (doc: string, user = 'ana') => ask(`/api/picture?user=${user}&id=${doc}`);
	for (const doc of [id.thesis, id.read]) {
		const r = await pic(doc);
		expect([r.status, r.headers.get('content-type')]).toEqual([200, 'image/png']);
		expect(r.headers.get('x-content-type-options')).toBe('nosniff');
		expect(new Uint8Array(await r.arrayBuffer())).toEqual(PNG);
	}
	for (const doc of [id.secret, id.trash, id.write, 'x', ''])
		expect((await pic(doc)).status).toBe(404);
	expect((await pic(id.thesis, 'new')).status).toBe(404);
	expect((await pic(id.thesis, 'anna')).status).toBe(404);
});

test('documents of a team: for its members, until they are taken out', async () => {
	const json = (method: string, body: unknown) => ({
		method,
		body: JSON.stringify(body),
		headers: { 'content-type': 'application/json' }
	});
	const team = (await (
		await s.as('ben')('/api/team', json('POST', { name: 'Lab', ns: 'lab' }))
	).json()) as { id: string };
	const doc = await make('ben', 'Badgers');
	const seen = async (user: string) =>
		Promise.all(
			[`/api/list?user=${user}`, `/api/search?q=badgers&user=${user}`].map(async (p) =>
				((await (await ask(p)).json()) as { id: string }[]).some((d) => d.id === doc)
			)
		);
	const member = `/api/team/${team.id}/member/cleo`;
	await s.as('cleo')('/api/doc');
	expect((await s.as('ben')(member, json('PUT', { role: 'read' }))).status).toBe(200);
	expect(await seen('cleo')).toEqual([false, false]);
	const moved = await s.as('ben')(`/api/doc/${doc}/owner`, json('PUT', { team: team.id }));
	expect(moved.status).toBe(200);
	await Bun.sleep(2500); // the search text is written after 2 s
	expect(await seen('cleo')).toEqual([true, true]);
	expect(await seen('new')).toEqual([false, false]);
	expect((await s.as('ben')(member, json('DELETE', {}))).status).toBe(200);
	expect(await seen('cleo')).toEqual([false, false]);
}, 15_000);
