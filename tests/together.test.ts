// Sharing and teams through the routes, with several people signed in.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { start, type Server } from './server.ts';

let s: Server;
beforeAll(async () => {
	s = await start();
	for (const u of ['ann', 'bob', 'wim', 'rea', 'eve']) await s.as(u)('/api/doc');
}, 60_000);
afterAll(() => s.stop());

const json = (method: string, body: unknown = {}): RequestInit => ({
	method,
	body: JSON.stringify(body)
});
async function ask<T = unknown>(user: string, path: string, init: RequestInit = {}) {
	const r = await s.as(user)(path, init);
	return { status: r.status, body: (await r.json().catch(() => null)) as T };
}
const make = async (user: string, more: object = {}) =>
	(await ask<{ id: string }>(user, '/api/doc', json('POST', { title: 'T', ...more }))).body.id;
async function lab(ns: string) {
	const { id } = (await ask<{ id: string }>('ann', '/api/team', json('POST', { name: 'Lab', ns })))
		.body;
	await ask('ann', `/api/team/${id}/member/wim`, json('PUT', { role: 'write' }));
	await ask('ann', `/api/team/${id}/member/rea`, json('PUT', { role: 'read' }));
	return id;
}
/** Resolves when the stream ends, with how long that took. */
async function streaming(user: string, id: string) {
	const r = await s.as(user)(`/api/doc/${id}/events`);
	expect(r.status).toBe(200);
	const from = Date.now();
	return { ended: r.text().then(() => Date.now() - from), from };
}

describe('sharing a document', () => {
	test('only the owner shares; everybody on it sees who else is', async () => {
		const id = await make('ann');
		const put = (user: string, who: string, role: unknown) =>
			ask(user, `/api/doc/${id}/member/${who}`, json('PUT', { role }));
		expect((await put('eve', 'eve', 'write')).status).toBe(404);
		expect((await put('ann', 'bob', 'read')).status).toBe(200);
		expect((await put('ann', 'bob', 'owner')).status).toBe(400);
		expect((await put('bob', 'bob', 'write')).status).toBe(403);
		expect((await put('ann', 'ann', 'read')).status).toBe(409);
		const seen = await ask<{ people: { user: string; role: string }[] }>(
			'bob',
			`/api/doc/${id}/member`
		);
		expect(seen.body.people.map((p) => [p.user, p.role])).toEqual([
			['ann', 'owner'],
			['bob', 'read']
		]);
		expect((await ask('eve', `/api/doc/${id}/member`)).status).toBe(404);
	});
	test('people take themself out, but not each other', async () => {
		const id = await make('ann');
		for (const u of ['bob', 'wim'])
			await ask('ann', `/api/doc/${id}/member/${u}`, json('PUT', { role: 'write' }));
		expect((await ask('bob', `/api/doc/${id}/member/wim`, json('DELETE'))).status).toBe(403);
		expect((await ask('bob', `/api/doc/${id}/member/bob`, json('DELETE'))).status).toBe(200);
		expect((await ask('bob', `/api/doc/${id}`)).status).toBe(404);
		expect((await ask('wim', `/api/doc/${id}`)).status).toBe(200);
	});
	test('whoever is removed is cut off at once; others are not', async () => {
		const id = await make('ann');
		for (const u of ['bob', 'wim'])
			await ask('ann', `/api/doc/${id}/member/${u}`, json('PUT', { role: 'write' }));
		const [bob, wim] = [await streaming('bob', id), await streaming('wim', id)];
		await ask('ann', `/api/doc/${id}/member/bob`, json('DELETE'));
		expect(await Promise.race([bob.ended, Bun.sleep(1500).then(() => Infinity)])).toBeLessThan(
			1000
		);
		expect(await Promise.race([wim.ended, Bun.sleep(200).then(() => 'open')])).toBe('open');
		// another role: the stream ends too, and the browser asks which one it is now
		await ask('ann', `/api/doc/${id}/member/wim`, json('PUT', { role: 'read' }));
		expect(await Promise.race([wim.ended, Bun.sleep(1500).then(() => Infinity)])).toBeLessThan(
			1500
		);
	});
});

describe('teams', () => {
	test('strangers get 404 for all of it, members see it, admins change it', async () => {
		const id = await lab('roles');
		const all: [string, RequestInit, number, number, number][] = [
			['', {}, 200, 200, 404],
			['', json('PATCH', { name: 'Lab 2' }), 200, 409, 404],
			['/member/eva', json('PUT', { role: 'read' }), 200, 409, 404],
			['/member/eva', json('DELETE'), 200, 409, 404],
			['/member/ann', json('DELETE'), 409, 409, 404],
			['', json('DELETE'), 200, 409, 404]
		];
		for (const [path, init, admin, member, stranger] of all) {
			expect((await ask('eve', `/api/team/${id}${path}`, init)).status).toBe(stranger);
			expect((await ask('rea', `/api/team/${id}${path}`, init)).status).toBe(member);
			expect((await ask('ann', `/api/team/${id}${path}`, init)).status).toBe(admin);
		}
		expect((await ask('ann', '/api/team', json('POST', { name: 'X', ns: 'roles' }))).status).toBe(
			409
		);
	});
	test('documents, folders, copies and imports in a team', async () => {
		const team = await lab('things');
		const f = await ask<{ id: string }>('wim', '/api/folder', json('POST', { name: 'F', team }));
		const id = await make('wim', { team, folder: f.body.id });
		for (const what of [{ team }, { team, package: 'x' }])
			expect((await ask('rea', '/api/doc', json('POST', what))).status).toBe(403);
		expect((await ask('rea', '/api/folder', json('POST', { name: 'F', team }))).status).toBe(400);
		const copy = await ask<{ id: string }>('wim', `/api/doc/${id}/copy`, json('POST', { team }));
		expect((await ask('rea', `/api/doc/${id}/copy`, json('POST', { team }))).status).toBe(403);
		const zip = await (await s.as('ann')(`/api/doc/${id}/zip`)).bytes();
		const sent = { method: 'POST', body: zip, headers: { 'content-type': 'application/zip' } };
		const got = await ask<{ id: string }>('wim', `/api/import?team=${team}`, sent);
		expect((await ask('rea', `/api/import?team=${team}`, sent)).status).toBe(403);
		type Lib = {
			docs: { id: string; team: string; role: string; folder: string | null }[];
			folders: { id: string; team: string | null }[];
			teams: { id: string; role: string }[];
		};
		const { body } = await ask<Lib>('rea', '/api/doc');
		const there = body.docs.filter((d) => d.team === team);
		expect(there.map((d) => d.id).sort()).toEqual([id, copy.body.id, got.body.id].sort());
		expect(new Set(there.map((d) => d.role))).toEqual(new Set(['read']));
		expect(there.find((d) => d.id === id)!.folder).toBe(f.body.id);
		expect(body.folders).toContainEqual(expect.objectContaining({ id: f.body.id, team }));
		expect(body.teams).toContainEqual(expect.objectContaining({ id: team, role: 'read' }));
		// into the trash and back: admins only
		expect((await ask('wim', `/api/doc/${id}`, json('DELETE'))).status).toBe(403);
		expect((await ask('ann', `/api/doc/${id}`, json('DELETE'))).status).toBe(200);
		expect((await ask('wim', `/api/doc/${id}`)).status).toBe(404);
		expect((await ask('ann', `/api/doc/${id}/restore`, json('POST'))).status).toBe(200);
	});
	test('leaving the team cuts off its documents at once', async () => {
		const team = await lab('leaving');
		const id = await make('ann', { team });
		const wim = await streaming('wim', id);
		expect((await ask('wim', `/api/team/${team}/member/wim`, json('DELETE'))).status).toBe(200);
		expect(await Promise.race([wim.ended, Bun.sleep(1500).then(() => Infinity)])).toBeLessThan(
			1000
		);
	});
	test('moving in and out', async () => {
		const team = await lab('moving');
		const id = await make('wim');
		const to = (user: string, team: string | null) =>
			ask(user, `/api/doc/${id}/owner`, json('PUT', { team }));
		expect((await to('ann', team)).status).toBe(404);
		expect((await to('wim', crypto.randomUUID())).status).toBe(409);
		expect((await to('wim', team)).status).toBe(200);
		expect((await to('wim', null)).status).toBe(403);
		const ann = await streaming('wim', id);
		expect((await to('ann', null)).status).toBe(200);
		expect(await Promise.race([ann.ended, Bun.sleep(1500).then(() => Infinity)])).toBeLessThan(
			1000
		);
	});
});

test('names to suggest: everybody who was here', async () => {
	const { body } = await ask<{ name: string; display: string }[]>('eve', '/api/users');
	expect(body.map((u) => u.name)).toEqual(['ann', 'bob', 'eve', 'rea', 'wim']);
	expect(Object.keys(body[0]).sort()).toEqual(['display', 'name']);
});

test('the state says whether the document is really the user’s own', async () => {
	const team = await lab('own-state');
	const [mine, ours] = [await make('ann'), await make('ann', { team })];
	const state = async (id: string) => {
		const { role, own } = (await ask<{ role: string; own: boolean }>('ann', `/api/doc/${id}/state`))
			.body;
		return [role, own];
	};
	expect([await state(mine), await state(ours)]).toEqual([
		['owner', true],
		['owner', false]
	]);
});
