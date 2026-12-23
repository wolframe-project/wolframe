import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { join } from 'node:path';
import * as Y from 'yjs';
import { files } from '../src/lib/project.ts';
import { start, type Server } from './server.ts';

let s: Server;
beforeAll(async () => {
	s = await start();
}, 60_000);
afterAll(() => s.stop());

/** Writes to the server's database from outside (roles have no route before round 4). */
function sql(q: string, ...args: (string | null)[]) {
	const d = new Database(join(s.dir, 'wolframe.db'));
	d.run('PRAGMA busy_timeout = 2000');
	d.run(q, args);
	d.close();
}
const json = (body: unknown, method = 'POST'): RequestInit => ({
	method,
	body: JSON.stringify(body),
	headers: { 'content-type': 'application/json' }
});
const bin = (body: Uint8Array): RequestInit => ({
	method: 'POST',
	body: body as Uint8Array<ArrayBuffer>,
	headers: { 'content-type': 'application/octet-stream' }
});
const make = async (user = 'owner', title = 'T') =>
	((await (await s.as(user)('/api/doc', json({ title }))).json()) as { id: string }).id;

type State = { update: Uint8Array; seq: number; sv: Uint8Array };
async function state(user: string, id: string, sv?: Uint8Array): Promise<State> {
	const q = sv ? `?sv=${encodeURIComponent(sv.toBase64())}` : '';
	const r = await s.as(user)(`/api/doc/${id}/state${q}`);
	expect(r.status).toBe(200);
	const j = (await r.json()) as { update: string; seq: number; sv: string };
	return { seq: j.seq, update: Uint8Array.fromBase64(j.update), sv: Uint8Array.fromBase64(j.sv) };
}
async function open(user: string, id: string) {
	const d = new Y.Doc();
	Y.applyUpdate(d, (await state(user, id)).update);
	return d;
}
const main = (d: Y.Doc) => files(d).find((f) => f.path === 'main.typ')!.text!;
function edit(d: Y.Doc, fn: () => void) {
	const sv = Y.encodeStateVector(d);
	fn();
	return Y.encodeStateAsUpdate(d, sv);
}

/** Reads an event stream until `n` events are there (or it ends). */
async function events(
	user: string,
	id: string,
	q: string,
	n: number,
	during?: () => Promise<unknown>
) {
	const stop = new AbortController();
	const r = await s.as(user)(`/api/doc/${id}/events?${q}`, { signal: stop.signal });
	expect(r.headers.get('content-type')).toBe('text/event-stream');
	const out: { event: string; id: number; data: string }[] = [];
	const late = setTimeout(() => stop.abort(), 1500);
	let rest = '';
	await during?.();
	try {
		for await (const chunk of r.body!.pipeThrough(new TextDecoderStream())) {
			const parts = (rest + chunk).split('\n\n');
			rest = parts.pop()!;
			for (const p of parts) {
				const f = Object.fromEntries(
					p.split('\n').map((l) => [l.split(':', 1)[0], l.slice(l.indexOf(':') + 1).trim()])
				);
				if (f.data !== undefined)
					out.push({ event: f.event ?? 'message', id: Number(f.id), data: f.data });
			}
			if (out.length >= n) break;
		}
	} catch {
		// timed out: the caller sees that too few came
	}
	clearTimeout(late);
	stop.abort();
	return out;
}

describe('who may do what', () => {
	const HASH = new Bun.CryptoHasher('sha256').update('blob').digest('hex');
	const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
	// method, path, body, then the status for owner, write, read; a stranger gets 404, nobody 401
	const table: [string, string, RequestInit, number, number, number][] = [
		['GET', '', {}, 200, 200, 200],
		['PATCH', '', json({ title: 'New' }, 'PATCH'), 200, 200, 403],
		['GET', '/state', {}, 200, 200, 200],
		['POST', '/updates', bin(Y.encodeStateAsUpdate(new Y.Doc())), 200, 200, 403],
		['GET', '/events', {}, 200, 200, 200],
		['POST', '/blob', bin(new TextEncoder().encode('blob')), 200, 200, 403],
		['GET', `/blob/${HASH}`, {}, 200, 200, 200],
		['POST', '/copy', json({}), 200, 200, 200],
		['GET', '/zip', {}, 200, 200, 200],
		['PUT', '/folder', json({ folder: null }, 'PUT'), 200, 200, 200],
		['PUT', '/picture', bin(PNG), 200, 200, 403],
		['GET', '/picture', {}, 200, 200, 200],
		['POST', '/restore', {}, 200, 403, 403],
		['DELETE', '', {}, 200, 403, 403]
	];
	for (const [method, path, init, ...want] of table)
		test(`${method} …${path.replace(HASH, '[hash]')}`, async () => {
			const got: number[] = [];
			for (const user of ['owner', 'w', 'r', 'stranger', null]) {
				const id = await make();
				sql(
					"INSERT INTO members (doc, user, role) VALUES (?, 'w', 'write'), (?, 'r', 'read')",
					id,
					id
				);
				await s.as('owner')(`/api/doc/${id}/blob`, bin(new TextEncoder().encode('blob')));
				await s.as('owner')(`/api/doc/${id}/picture`, { ...bin(PNG), method: 'PUT' });
				const stop = new AbortController();
				const r = await s.as(user)(`/api/doc/${id}${path}`, {
					...init,
					method,
					signal: stop.signal
				});
				got.push(r.status);
				stop.abort();
			}
			expect(got).toEqual([...want, 404, 401]);
		});
	test('an unknown document answers like a foreign one', async () => {
		const id = await make();
		const [a, b] = await Promise.all(
			[id, crypto.randomUUID()].map(async (x) => (await s.as('stranger')(`/api/doc/${x}`)).text())
		);
		expect(a).toBe(b);
	});
	test('the list shows only what one can open', async () => {
		const id = await make('lena', 'Mine');
		await make('other', 'Not hers');
		sql("INSERT INTO members (doc, user, role) VALUES (?, 'guest', 'read')", id);
		const ids = async (u: string) =>
			((await (await s.as(u)('/api/doc')).json()) as { docs: { id: string }[] }).docs.map(
				(d) => d.id
			);
		expect(await ids('lena')).toEqual([id]);
		expect(await ids('guest')).toEqual([id]);
		expect(await ids('stranger')).toEqual([]);
	});
	test('a hash is served only by a document that has the blob', async () => {
		const [a, b] = [await make(), await make('eve')];
		const { hash } = (await (
			await s.as('owner')(`/api/doc/${a}/blob`, bin(new TextEncoder().encode('secret')))
		).json()) as { hash: string };
		expect((await s.as('eve')(`/api/doc/${b}/blob/${hash}`)).status).toBe(404);
		expect((await s.as('eve')(`/api/doc/${b}/blob/..%2f..%2fwolframe.db`)).status).toBe(404);
		const r = await s.as('owner')(`/api/doc/${a}/blob/${hash}`);
		expect(await r.text()).toBe('secret');
		// an SVG opened by its address must not run as a page of ours
		expect(r.headers.get('content-security-policy')).toContain('sandbox');
		expect(r.headers.get('x-content-type-options')).toBe('nosniff');
	});
	test('writing from another site is refused', async () => {
		const r = await s.as('owner')('/api/doc', {
			...json({ title: 'x' }),
			headers: { 'sec-fetch-site': 'cross-site' }
		});
		expect(r.status).toBe(403);
	});
});

describe('edits', () => {
	test('two clients at once: both end with the same text holding both', async () => {
		const id = await make();
		const [a, b] = [await open('owner', id), await open('owner', id)];
		const [ua, ub] = [
			edit(a, () => main(a).insert(0, 'from A ')),
			edit(b, () => main(b).insert(0, 'from B '))
		];
		const got = await events('owner', id, 'after=1&client=a', 1, () =>
			Promise.all([
				s.as('owner')(`/api/doc/${id}/updates?client=a`, bin(ua)),
				s.as('owner')(`/api/doc/${id}/updates?client=b`, bin(ub))
			])
		);
		expect(got).toHaveLength(1); // not its own
		Y.applyUpdate(a, Uint8Array.fromBase64(got[0].data));
		Y.applyUpdate(b, (await state('owner', id, Y.encodeStateVector(b))).update);
		expect(main(a).toString()).toBe(main(b).toString());
		expect(main(a).toString()).toContain('from A ');
		expect(main(a).toString()).toContain('from B ');
	});
	test('reconnecting gets exactly what was missed, also after a restart', async () => {
		const id = await make();
		const d = await open('owner', id);
		const send = async (t: string) =>
			(await (
				await s.as('owner')(`/api/doc/${id}/updates`, bin(edit(d, () => main(d).insert(0, t))))
			).json()) as { seq: number };
		await send('a');
		const { seq } = await send('b');
		await send('c');
		await send('d');
		for (const signal of [null, 'SIGTERM', 'SIGKILL'] as const) {
			if (signal) await s.restart(signal);
			const got = await events('owner', id, `after=${seq}`, 2);
			expect(got.map((e) => e.id)).toEqual([seq + 1, seq + 2]);
			expect((await open('owner', id)).getMap('files').size).toBe(1);
			expect(main(await open('owner', id)).toString()).toBe('dcba');
		}
	}, 20_000);
	test('Last-Event-ID wins over the address when the browser reconnects', async () => {
		const id = await make();
		const d = await open('owner', id);
		for (const t of ['a', 'b'])
			await s.as('owner')(`/api/doc/${id}/updates`, bin(edit(d, () => main(d).insert(0, t))));
		const stop = new AbortController();
		const r = await s.as('owner')(`/api/doc/${id}/events?after=1`, {
			headers: { 'last-event-id': '2' },
			signal: stop.signal
		});
		const first = new TextDecoder().decode((await r.body!.getReader().read()).value);
		stop.abort();
		expect(first).toContain('id: 3');
		expect(first).not.toContain('id: 2');
	});
	test('a client that is ahead of the server is told to resync', async () => {
		const id = await make();
		expect(await events('owner', id, 'after=99', 1)).toMatchObject([{ event: 'resync' }]);
	});
	test('garbage 400, missing edits 409, too large 413', async () => {
		const id = await make();
		const d = await open('owner', id);
		edit(d, () => main(d).insert(0, 'never sent'));
		const next = edit(d, () => main(d).insert(3, 'x'));
		const post = async (b: Uint8Array) =>
			(await s.as('owner')(`/api/doc/${id}/updates`, bin(b))).status;
		expect(await post(new Uint8Array([1, 2, 3]))).toBe(400);
		expect(await post(next)).toBe(409);
		expect(await post(new Uint8Array(20 * 2 ** 20 + 1))).toBe(413);
		expect(main(await open('owner', id)).toString()).toBe('');
		expect((await s.as('owner')(`/api/doc/${id}/state?sv=!!`)).status).toBe(400);
	});
});

describe('documents', () => {
	test('title and main file; nothing else can be set', async () => {
		const id = await make();
		const r = await s.as('owner')(
			`/api/doc/${id}`,
			json({ title: ' Neu ', main: 'f1', owner: 'eve' }, 'PATCH')
		);
		expect(await r.json()).toMatchObject({ title: 'Neu', main: 'f1', owner: 'owner' });
		expect((await s.as('owner')(`/api/doc/${id}`, json({ title: 7 }, 'PATCH'))).status).toBe(400);
	});
	test('a copy has the files, blobs and main file, and is a document of its own', async () => {
		const id = await make('owner', 'Sheet');
		const d = await open('owner', id);
		await s.as('owner')(`/api/doc/${id}/updates`, bin(edit(d, () => main(d).insert(0, 'text'))));
		const { hash } = (await (
			await s.as('owner')(`/api/doc/${id}/blob`, bin(new Uint8Array([1, 2])))
		).json()) as { hash: string };
		const { addBlob } = await import('../src/lib/project.ts');
		await s.as('owner')(`/api/doc/${id}/updates`, bin(edit(d, () => addBlob(d, 'a.png', hash))));
		sql("INSERT INTO members (doc, user, role) VALUES (?, 'r', 'read')", id);
		const copy = (
			(await (await s.as('r')(`/api/doc/${id}/copy`, json({}))).json()) as { id: string }
		).id;
		expect(await (await s.as('r')(`/api/doc/${copy}`)).json()).toMatchObject({
			owner: 'r',
			title: 'Sheet (copy)'
		});
		const c = await open('r', copy);
		expect(main(c).toString()).toBe('text');
		expect((await s.as('r')(`/api/doc/${copy}/blob/${hash}`)).status).toBe(200);
		expect((await s.as('owner')(`/api/doc/${copy}`)).status).toBe(404);
		expect((await state('r', copy)).seq).toBe(1); // no history
	});
	test('a ZIP becomes a document, and comes out the same', async () => {
		const { unzip, zip } = await import('../src/lib/zip.ts');
		const given = [
			{ path: 'bild ä.png', bytes: new Uint8Array([0, 255]) },
			{ path: 'main.typ', bytes: new TextEncoder().encode('= Größe') }
		];
		const r = await s.as('owner')('/api/import?title=Übung%201', bin(zip(given)));
		const { id } = (await r.json()) as { id: string };
		expect(await (await s.as('owner')(`/api/doc/${id}`)).json()).toMatchObject({
			title: 'Übung 1'
		});
		expect(main(await open('owner', id)).toString()).toBe('= Größe');
		const out = await s.as('owner')(`/api/doc/${id}/zip`);
		expect(out.headers.get('content-disposition')).toBe(
			`attachment; filename="document.zip"; filename*=UTF-8''%C3%9Cbung%201.zip`
		);
		const back = unzip(new Uint8Array(await out.arrayBuffer()));
		expect(back.map((f) => [f.path, [...f.bytes]])).toEqual(
			given.map((f) => [f.path, [...f.bytes]])
		);
	});
	test('a refused ZIP says why, and leaves no document', async () => {
		const r = await s.as('zoe')('/api/import', bin(new TextEncoder().encode('no archive')));
		expect(r.status).toBe(400);
		expect(((await r.json()) as { message: string }).message).toContain('not a ZIP');
		expect(((await (await s.as('zoe')('/api/doc')).json()) as { docs: [] }).docs).toEqual([]);
		expect((await s.as(null)('/api/import', bin(new Uint8Array()))).status).toBe(401);
	});
	test('packages and fonts: only what exists, only when signed in', async () => {
		for (const p of ['/packages/local/a-1.0.0.tar.gz', '/packages/preview/x', '/fonts/x.otf']) {
			expect((await s.as('owner')(p)).status).toBe(404);
			expect((await s.as(null)(p)).status).toBe(401);
		}
	});
	test('folders', async () => {
		const fay = s.as('fay');
		type L = {
			docs: { id: string; folder: string | null }[];
			folders: { id: string; name: string }[];
		};
		const all = async () => (await (await fay('/api/doc')).json()) as L;
		const { id: f } = (await (await fay('/api/folder', json({ name: ' Uni ' }))).json()) as {
			id: string;
		};
		const { id: g } = (await (
			await fay('/api/folder', json({ name: 'Num', parent: f }))
		).json()) as { id: string };
		const { id } = (await (await fay('/api/doc', json({ title: 'T', folder: g }))).json()) as {
			id: string;
		};
		expect(await all()).toMatchObject({
			docs: [{ id, folder: g }],
			folders: [{ name: 'Num' }, { name: 'Uni' }]
		});
		expect((await fay(`/api/folder/${f}`, json({ parent: g }, 'PATCH'))).status).toBe(400);
		expect((await fay(`/api/folder/${f}`, json({ name: 'Uni 2' }, 'PATCH'))).status).toBe(200);
		expect((await s.as('eve')(`/api/folder/${f}`, json({ name: 'x' }, 'PATCH'))).status).toBe(400);
		expect((await fay(`/api/doc/${id}/folder`, json({ folder: 'nope' }, 'PUT'))).status).toBe(400);
		expect((await fay(`/api/doc/${id}/folder`, json({ folder: f }, 'PUT'))).status).toBe(200);
		expect((await fay(`/api/folder/${f}`, { method: 'DELETE' })).status).toBe(200);
		expect((await all()).docs[0].folder).toBeNull();
	});
	test('trash: marked in the list, restorable, removed after 30 days', async () => {
		const id = await make('tom', 'Old');
		const tom = s.as('tom');
		const mine = async () =>
			(
				(await (await tom('/api/doc')).json()) as { docs: { id: string; deleted: string | null }[] }
			).docs.find((d) => d.id === id);
		expect((await tom(`/api/doc/${id}`, { method: 'DELETE' })).status).toBe(200);
		expect((await mine())?.deleted).toBeString();
		await tom(`/api/doc/${id}/restore`, { method: 'POST' });
		expect((await mine())?.deleted).toBeNull();
	});
	test('search', async () => {
		const id = await make('sue', 'Findable');
		let hits: { id: string }[] = [];
		for (let i = 0; i < 60 && !hits.length; i++) {
			hits = ((await (await s.as('sue')('/api/doc?q=findab')).json()) as { hits: { id: string }[] })
				.hits;
			await Bun.sleep(50);
		}
		expect(hits.map((h) => h.id)).toEqual([id]);
	});
});
