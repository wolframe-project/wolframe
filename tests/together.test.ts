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

describe('who is here', () => {
	type Said = { event: string; data: unknown };
	/** An open tab: what the stream says about people and the document. */
	async function tab(user: string, id: string, client: string) {
		const stop = new AbortController();
		const r = await s.as(user)(`/api/doc/${id}/events?after=99&client=${client}`, {
			signal: stop.signal
		});
		const said: Said[] = [];
		void (async () => {
			let rest = '';
			for await (const chunk of r.body!.pipeThrough(new TextDecoderStream())) {
				const parts = (rest + chunk).split('\n\n');
				rest = parts.pop()!;
				for (const p of parts) {
					const [, event, data] = /^event: (who|here|gone|meta)\ndata: (.*)$/m.exec(p) ?? [];
					if (event) said.push({ event, data: JSON.parse(data) });
				}
			}
		})().catch(() => {});
		const wait = async (event: string, ms = 2000) => {
			for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(5)) {
				const i = said.findIndex((x) => x.event === event);
				if (i >= 0) return said.splice(i, 1)[0].data as never;
			}
			throw new Error(`no ${event} for ${user}`);
		};
		return { wait, said, leave: () => stop.abort() };
	}
	const at = { anchor: { item: 1 }, head: { item: 1 } };
	const move = (user: string, id: string, client: string, cursor: unknown = at) =>
		ask(user, `/api/doc/${id}/here`, json('POST', { client, cursor, file: 'f1' }));

	test('coming, moving, leaving; the server says the name', async () => {
		const id = await make('ann');
		await ask('ann', `/api/doc/${id}/member/bob`, json('PUT', { role: 'read' }));
		const ann = await tab('ann', id, 'tab-ann-1');
		expect(await ann.wait('who')).toEqual([] as never);
		const bob = await tab('bob', id, 'tab-bob-1');
		const [a] = (await bob.wait('who')) as { n: number; user: string; color: number }[];
		expect(a.user).toBe('ann');
		const b = (await ann.wait('here')) as { n: number; user: string; color: number };
		expect(b).toMatchObject({ user: 'bob', display: 'bob', cursor: null });
		expect(b.color).not.toBe(a.color);
		expect((await move('bob', id, 'tab-bob-1')).status).toBe(200);
		expect(await ann.wait('here')).toEqual({ ...b, cursor: at, file: 'f1' } as never);
		// not with somebody else's tab, and not without having come
		await move('bob', id, 'tab-ann-1');
		await move('bob', id, 'unknown-1');
		expect((await move('eve', id, 'tab-bob-1')).status).toBe(404);
		expect((await move('bob', id, 'tab-bob-1', 'x'.repeat(5000))).status).toBe(413);
		await Bun.sleep(50);
		expect(ann.said).toEqual([]);
		expect(bob.said).toEqual([]);
		bob.leave();
		expect(await ann.wait('gone', 5000)).toBe(b.n as never);
		ann.leave();
	}, 10_000);
	test('a stream that begins again right away is no coming and going', async () => {
		const id = await make('ann');
		await ask('ann', `/api/doc/${id}/member/bob`, json('PUT', { role: 'write' }));
		const [ann, bob] = [await tab('ann', id, 'tab-ann-2'), await tab('bob', id, 'tab-bob-2')];
		await ann.wait('here');
		bob.leave();
		await Bun.sleep(100);
		const again = await tab('bob', id, 'tab-bob-2');
		await Bun.sleep(3500);
		expect(ann.said.filter((x) => x.event === 'gone')).toEqual([]);
		// removed: gone at once
		await ask('ann', `/api/doc/${id}/member/bob`, json('DELETE'));
		await ann.wait('gone', 500);
		again.leave();
		ann.leave();
	}, 10_000);
	test('a new title is told to those who have it open', async () => {
		const id = await make('ann');
		const ann = await tab('ann', id, 'tab-ann-3');
		await ask('ann', `/api/doc/${id}`, json('PATCH', { title: 'New' }));
		await ann.wait('meta');
		ann.leave();
	});
});

describe('where a package may be used', () => {
	const toml = (name: string) =>
		`[package]\nname = "${name}"\nversion = "1.0.0"\nentrypoint = "lib.typ"\n`;
	async function put(user: string, all: Record<string, string>, team?: string) {
		const { zip } = await import('../src/lib/zip.ts');
		const body = zip(
			Object.entries(all).map(([path, t]) => ({ path, bytes: new TextEncoder().encode(t) }))
		) as Uint8Array<ArrayBuffer>;
		const r = await s.as(user)(`/api/import?title=T${team ? `&team=${team}` : ''}`, {
			method: 'POST',
			body,
			headers: { 'content-type': 'application/octet-stream' }
		});
		return ((await r.json()) as { id: string }).id;
	}
	const file = (user: string, name: string, doc?: string) =>
		s
			.as(user)(`/packages/ann/${name}-1.0.0.tar.gz${doc ? `?doc=${doc}` : ''}`)
			.then((r) => r.status);

	test('released for a team, then for nobody else: the routes', async () => {
		const team = await lab('reach-lab');
		const id = await put('ann', { 'typst.toml': toml('tools'), 'lib.typ': '' });
		const go = (user: string, reach?: unknown) =>
			ask(user, `/api/doc/${id}/release`, json('POST', { version: '1.0.0', reach }));
		for (const bad of [7, {}, { who: 'x' }, { who: 'teams', teams: [1] }])
			expect((await go('ann', bad)).status).toBe(400);
		expect((await go('ann', { who: 'teams', teams: [] })).status).toBe(409);
		expect((await go('ann', { who: 'teams', teams: [team] })).status).toBe(200);
		const text = '#import "@ann/tools:1.0.0"';
		const [ours, wims] = [await put('ann', { 'main.typ': text }, team), await make('wim')];
		expect(await file('rea', 'tools', ours)).toBe(404); // nobody has used it yet
		expect(await file('wim', 'tools', ours)).toBe(200);
		expect(await file('rea', 'tools', ours)).toBe(200);
		expect(await file('wim', 'tools', wims)).toBe(404);
		expect(await file('wim', 'tools')).toBe(404);
		expect(await file('eve', 'tools', ours)).toBe(404);

		const own = (user: string, q: string) => ask<{ name: string }[]>(user, `/api/packages/own${q}`);
		expect((await own('wim', `?doc=${ours}`)).body.map((p) => p.name)).toEqual(['tools']);
		expect((await own('wim', `?team=${team}`)).body.map((p) => p.name)).toEqual(['tools']);
		expect((await own('wim', '')).body).toEqual([]);
		expect((await own('eve', `?doc=${ours}`)).status).toBe(404);
		expect((await own('eve', `?team=${team}`)).status).toBe(403);

		// what it would mean, and then doing it
		const what = (user: string, q: string) =>
			ask<{ left: { docs: { id: string }[] } }>(user, `/api/doc/${id}/package/effect?${q}`);
		expect((await what('ann', 'who=own')).body.left.docs.map((d) => d.id)).toEqual([ours]);
		expect((await what('ann', `who=teams&team=${team}`)).body.left.docs).toEqual([]);
		expect((await what('ann', 'who=x')).status).toBe(400);
		expect((await what('wim', 'who=own')).status).toBe(404);
		const change = (user: string, reach: unknown) =>
			ask<{ reach: unknown }>(user, `/api/doc/${id}/package`, json('PATCH', { reach }));
		expect((await change('wim', { who: 'own', teams: [] })).status).toBe(404);
		expect((await change('ann', { who: 'own', teams: [] })).body.reach).toEqual({
			who: 'own',
			teams: []
		});
		expect(await file('wim', 'tools', ours)).toBe(200);
		expect(await file('wim', 'tools', await put('wim', { 'main.typ': text }, team))).toBe(404);
	});
	test('what isn’t released is named before sharing, to the owner only', async () => {
		await put('ann', { 'typst.toml': toml('draft'), 'lib.typ': '' });
		const doc = await put('ann', { 'main.typ': '#import "@ann/draft:1.0.0"' });
		const get = (user: string) => ask(user, `/api/doc/${doc}/package-use`);
		expect((await get('ann')).body).toEqual(['@ann/draft:1.0.0'] as never);
		expect((await get('eve')).status).toBe(404);
		await ask('ann', `/api/doc/${doc}/member/bob`, json('PUT', { role: 'write' }));
		expect((await get('bob')).status).toBe(403);
	});
});

test('somebody removed while their request is still arriving changes nothing', async () => {
	const id = await make('ann');
	await ask('ann', `/api/doc/${id}/member/bob`, json('PUT', { role: 'write' }));
	let send!: () => void;
	const rest = new Promise<void>((ok) => (send = ok));
	const body = new ReadableStream({
		async start(c) {
			c.enqueue(new TextEncoder().encode('{"title":'));
			await rest;
			c.enqueue(new TextEncoder().encode('"Bob"}'));
			c.close();
		}
	});
	const late = s.as('bob')(`/api/doc/${id}`, { method: 'PATCH', body });
	await Bun.sleep(150);
	await ask('ann', `/api/doc/${id}/member/bob`, json('DELETE'));
	send();
	expect((await late).status).toBe(404);
});
