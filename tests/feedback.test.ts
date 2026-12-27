// Feedback: who can send and read it, what is believed, and how long picture and copy stay.
import './setup.ts';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { existsSync, rmSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import * as Y from 'yjs';
import { addBlob } from '../src/lib/project.ts';
import {
	asText,
	MAX_TEXT,
	pack,
	pictureType,
	type Received,
	type Report,
	type Whole
} from '../src/lib/report.ts';
import { backup, blobPath, cleanBlobs, DATA_DIR, db, writeBlob } from '../src/lib/server/db.ts';
import { append, create, hasBlob } from '../src/lib/server/docs.ts';
import {
	blobOf,
	expire,
	fresh,
	mark,
	one,
	received,
	remove,
	take
} from '../src/lib/server/feedback.ts';
import { unzip, zip } from '../src/lib/zip.ts';
import { start, type Server } from './server.ts';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const COPY = zip([{ path: 'main.typ', bytes: new TextEncoder().encode('SECRET text') }]);
const report = (more: Partial<Report> = {}): Report => ({
	kind: 'Problem',
	text: 'The button does nothing',
	context: {
		rows: [['Page', 'Editor']],
		faults: [{ message: 'unknown variable: kin', where: 'ch2.typ, line 5', line: '$ kin $' }],
		trail: ['14:31:58 GET /packages/ana/sheet-1.2.0.zip 502']
	},
	...more
});
const status = (fn: () => unknown) => {
	try {
		fn();
		return 200;
	} catch (e) {
		return (e as { status?: number }).status ?? e;
	}
};

describe('what is kept', () => {
	test('exactly what was sent, with the title from the database', () => {
		const doc = create('ann', 'Thesis');
		const id = take('ann', pack(report({ doc }), PNG, COPY));
		expect(one(id)).toMatchObject({ ...report(), user: 'ann', doc, title: 'Thesis' });
		expect(one(id)).toMatchObject({ picture: true, copy: true, seen: false, done: null });
		expect(received()[0].id).toBe(id);
		expect('context' in received()[0]).toBe(false);
	});
	test('nothing along: neither picture nor copy', () => {
		const id = take('ann', pack(report()));
		expect(one(id)).toMatchObject({ picture: false, copy: false, doc: null, title: null });
		expect(status(() => blobOf(id, 'copy'))).toBe(404);
	});
	test('a document that the sender can’t open isn’t named', () => {
		const doc = create('bob', 'Secret plans');
		const id = take('ann', pack(report({ doc })));
		expect(one(id)).toMatchObject({ doc: null, title: null });
		expect(one(take('ann', pack(report({ doc: 'nothing' }))))).toMatchObject({ doc: null });
	});
	test('what isn’t a report is refused, and nothing of it is kept', () => {
		const before = received().length;
		const bad: [number, Uint8Array][] = [
			[400, new Uint8Array([1, 2, 3])],
			[400, zip([{ path: 'x', bytes: new Uint8Array([1]) }])],
			[400, pack(report({ text: '  \n' }))],
			[400, pack(report({ text: 5 as never }))],
			[400, pack(report({ kind: 'Praise' as never }))],
			[400, pack(report({ context: null as never }))],
			[400, pack(report({ context: { ...report().context, rows: ['x'] as never } }))],
			[400, pack(null as never)],
			[413, pack(report({ text: 'x'.repeat(MAX_TEXT + 1) }))],
			// small when packed, but a lot to unpack and to read
			[400, zip([{ path: 'report.json', bytes: new Uint8Array(100 * 2 ** 20).fill(91) }])],
			[400, zip([{ path: 'other.json', bytes: new Uint8Array(1) }])],
			[413, pack(report({ context: { ...report().context, trail: ['x'.repeat(100_001)] } }))],
			[400, pack(report(), new TextEncoder().encode('<svg onload="alert(1)"/>'))],
			[400, pack(report(), null, new TextEncoder().encode('no zip'))]
		];
		bad.forEach(([code, bytes], i) =>
			expect([i, status(() => take('bad', bytes))]).toEqual([i, code])
		);
		expect(received().length).toBe(before);
	});
	test('only ten in an hour, for each person', () => {
		for (let i = 0; i < 10; i++) take('eager', pack(report()));
		expect(status(() => take('eager', pack(report())))).toBe(429);
		take('other', pack(report()));
		db.run("UPDATE feedback SET at = '2020-01-01T00:00:00.000Z' WHERE user = 'eager'");
		take('eager', pack(report()));
	});
	test('pictures are known by their first bytes', () => {
		expect(pictureType(PNG)).toBe('image/png');
		expect(pictureType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
		expect(pictureType(new TextEncoder().encode('RIFF1234WEBPVP8 '))).toBe('image/webp');
		for (const s of ['', 'GIF89a', '<svg/>', 'RIFF1234WAVE'])
			expect(pictureType(new TextEncoder().encode(s))).toBeNull();
	});
	test('as text: everything, and nothing in it ends its block', () => {
		const id = take('txt', pack(report({ text: 'Try\n```\nthis\n```' }), PNG));
		const all = asText(one(id));
		for (const s of [
			'# Problem from txt',
			'- Page: Editor',
			'unknown variable: kin, ch2.typ, line 5'
		])
			expect(all).toContain(s);
		expect(all).toContain('````\nTry\n```\nthis\n```\n````');
		expect(all).toContain('A picture was sent along.');
		expect(all).not.toContain('A copy');
	});
});

describe('open, done, gone', () => {
	const old = (hash: string) => utimesSync(blobPath(hash), 0, 0);
	const later = (id: string, days: number) =>
		db.run('UPDATE feedback SET done = ? WHERE id = ?', [
			new Date(Date.now() - days * 86_400_000).toISOString(),
			id
		]);
	test('new until an admin has opened it', () => {
		const n = fresh();
		const id = take('new', pack(report()));
		expect(fresh()).toBe(n + 1);
		mark('root', id, { seen: true });
		expect(fresh()).toBe(n);
		expect(mark('root', id, { done: true }).done).toBeTruthy();
		expect(mark('root', id, { done: false }).done).toBeNull();
		expect(one(id).seen).toBe(true);
		expect(status(() => mark('root', 'nothing', { done: true }))).toBe(404);
	});
	test('picture and copy stay for 30 days after it was done, the text longer', () => {
		const copy = zip([{ path: 'main.typ', bytes: new TextEncoder().encode('kept?') }]);
		const id = take('kim', pack(report(), PNG, copy));
		const hash = blobOf(id, 'copy');
		old(hash);
		expire();
		cleanBlobs();
		expect(existsSync(blobPath(hash))).toBe(true);
		mark('root', id, { done: true });
		later(id, 29);
		expire();
		expect(one(id).copy).toBe(true);
		later(id, 31);
		expire();
		expect(one(id)).toMatchObject({ copy: false, picture: false, text: report().text });
		cleanBlobs();
		expect(existsSync(blobPath(hash))).toBe(false);
	});
	test('deleted: the files go once no backup knows them any more', () => {
		const copy = zip([{ path: 'main.typ', bytes: new TextEncoder().encode('in a backup') }]);
		const id = take('kim', pack(report(), null, copy));
		const hash = blobOf(id, 'copy');
		old(hash);
		const file = backup();
		remove(id);
		cleanBlobs();
		expect(existsSync(blobPath(hash))).toBe(true);
		rmSync(file);
		cleanBlobs();
		expect(existsSync(blobPath(hash))).toBe(false);
		expect(status(() => remove(id))).toBe(404);
	});
	test('backups from before there was feedback can still be read', () => {
		const hash = writeBlob(new TextEncoder().encode('only in an old backup'));
		old(hash);
		backup();
		const file = join(DATA_DIR, 'backups', 'wolframe-2020-01-01.db');
		const d = new Database(file, { create: true });
		d.run('CREATE TABLE doc_blobs (doc TEXT, hash TEXT)');
		d.run('CREATE TABLE releases (blob TEXT)');
		d.run('INSERT INTO doc_blobs VALUES (?, ?)', ['x', hash]);
		d.close();
		cleanBlobs();
		expect(existsSync(blobPath(hash))).toBe(true);
		rmSync(file);
	});
	test('knowing the hash of somebody’s copy doesn’t bring it into a document', () => {
		const copy = zip([{ path: 'main.typ', bytes: new TextEncoder().encode('not for eve') }]);
		const hash = blobOf(take('ann', pack(report(), null, copy)), 'copy');
		const mine = create('eve', 'Mine');
		const doc = new Y.Doc();
		addBlob(doc, 'x.zip', hash);
		append(mine, 'eve', Y.encodeStateAsUpdate(doc));
		expect(hasBlob(mine, hash)).toBe(false);
	});
});

describe('through the routes', () => {
	let s: Server;
	const as = (user: string | null, groups = 'users') => {
		const f = s.as(user);
		return (path: string, init: RequestInit = {}) =>
			f(path, { ...init, headers: { 'remote-groups': groups, ...(init.headers as object) } });
	};
	const send = (user: string | null, bytes: Uint8Array) =>
		as(user)('/api/feedback', {
			method: 'POST',
			body: bytes as Uint8Array<ArrayBuffer>,
			headers: { 'content-type': 'application/octet-stream' }
		});
	beforeAll(async () => {
		s = await start({ ADMIN_GROUP: 'admins' });
		for (const u of ['ann', 'root']) await s.as(u)('/api/doc');
	}, 60_000);
	afterAll(() => s.stop());

	test('everybody can send, only admins can read', async () => {
		expect((await send(null, pack(report()))).status).toBe(401);
		const r = await send('ann', pack(report(), PNG, COPY));
		expect(r.status).toBe(200);
		const { id } = (await r.json()) as { id: string };
		const one = `/api/admin/feedback/${id}`;
		const all: [string, RequestInit][] = [
			['/api/admin/feedback', {}],
			['/api/admin/feedback/fresh', {}],
			[one, {}],
			[`${one}/picture`, {}],
			[`${one}/copy`, {}],
			[one, { method: 'PATCH', body: '{"seen":true}' }],
			[one, { method: 'DELETE', body: '{}' }]
		];
		for (const [user, code] of [
			[null, 401],
			['ann', 404]
		] as const)
			for (const [path, init] of all)
				expect([path, (await as(user)(path, init)).status]).toEqual([path, code]);
		const root = as('root', 'admins');
		const list = (await (await root('/api/admin/feedback')).json()) as Received[];
		expect(list).toHaveLength(1);
		expect(list[0]).toMatchObject({ id, user: 'ann', seen: false });
		expect(await (await root('/api/admin/feedback/fresh')).json()).toBe(1);
		const picture = await root(`${one}/picture`);
		expect(picture.headers.get('content-type')).toBe('image/png');
		expect(picture.headers.get('x-content-type-options')).toBe('nosniff');
		expect(new Uint8Array(await picture.arrayBuffer())).toEqual(PNG);
		const copy = await root(`${one}/copy`);
		expect(copy.headers.get('content-disposition')).toStartWith('attachment');
		expect(unzip(new Uint8Array(await copy.arrayBuffer())).map((f) => f.path)).toEqual([
			'main.typ'
		]);
		const body = JSON.stringify({ seen: true, done: true });
		const done = (await (await root(one, { method: 'PATCH', body })).json()) as Whole;
		expect(done).toMatchObject({ seen: true, doneBy: 'root' });
		expect(await (await root('/api/admin/feedback/fresh')).json()).toBe(0);
		expect((await root(one, { method: 'DELETE', body: '{}' })).status).toBe(200);
		expect((await root(one)).status).toBe(404);
	});
	test('without a group of admins there is none', async () => {
		const t = await start();
		const r = await t.as('ann')('/api/feedback', {
			method: 'POST',
			body: pack(report()),
			headers: { 'content-type': 'application/octet-stream' }
		});
		expect(r.status).toBe(404);
		await t.stop();
	});
});
