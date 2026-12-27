// The times of a talk: only for who gave it.
import './setup.ts';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { db } from '../src/lib/server/db.ts';
import { create, purge } from '../src/lib/server/docs.ts';
import { addRun, KEPT, removeRun, runs } from '../src/lib/server/runs.ts';
import type { Run } from '../src/lib/times.ts';
import { start, type Server } from './server.ts';

const run = (more: Partial<Run> = {}): Run => ({
	id: crypto.randomUUID(),
	at: '2026-12-28T14:02:00.000Z',
	planned: 1200,
	slides: [
		{ title: 'Heat', seconds: 25 },
		{ title: '', seconds: 65 }
	],
	...more
});

describe('kept', () => {
	test('as it was sent, the newest first, once', () => {
		const doc = create('ann', 'Talk');
		const [old, late] = [run({ at: '2026-12-18T16:02:00.000Z' }), run()];
		for (const r of [late, old, late]) expect(addRun(doc, 'ann', r)).toBe(true);
		expect(runs(doc, 'ann')).toEqual([late, old]);
		expect(db.query('SELECT seconds FROM runs WHERE id = ?').get(late.id)).toEqual({ seconds: 90 });
	});
	test('more of the same talk takes its place, less doesn’t', () => {
		const doc = create('ann', 'Talk');
		const part = run();
		const whole = { ...part, slides: [part.slides[0], { title: '', seconds: 300 }] };
		for (const r of [part, whole, part]) addRun(doc, 'ann', r);
		expect(runs(doc, 'ann')).toEqual([whole]);
	});
	test('only for who gave the talk', () => {
		const doc = create('ann', 'Talk');
		const mine = run();
		addRun(doc, 'ann', mine);
		expect(runs(doc, 'ben')).toEqual([]);
		removeRun(doc, 'ben', mine.id);
		// the same id from somebody else changes nothing
		addRun(doc, 'ben', { ...mine, slides: [{ title: 'x', seconds: 999 }] });
		expect(runs(doc, 'ann')).toEqual([mine]);
		expect(runs(doc, 'ben')).toEqual([]);
		removeRun(doc, 'ann', mine.id);
		expect(runs(doc, 'ann')).toEqual([]);
	});
	test('not without end', () => {
		const doc = create('ann', 'Talk');
		const day = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString();
		for (let i = 0; i < KEPT + 3; i++) addRun(doc, 'ann', run({ at: day(i) }));
		const left = runs(doc, 'ann');
		expect(left.length).toBe(KEPT);
		expect(left.at(-1)!.at).toBe(day(3));
	});
	test('gone with the document', () => {
		const doc = create('ann', 'Talk');
		addRun(doc, 'ann', run());
		db.run('UPDATE documents SET deleted = ? WHERE id = ?', ['2020-01-01T00:00:00.000Z', doc]);
		purge();
		expect(db.query('SELECT 1 FROM runs WHERE doc = ?').get(doc)).toBeNull();
	});
	test('nothing else than a run', () => {
		const doc = create('ann', 'Talk');
		const slides = [{ title: 'a', seconds: 1 }];
		for (const bad of [
			null,
			3,
			[],
			{},
			run({ id: '../x' }),
			run({ at: 'yesterday' }),
			run({ at: '2026-99-28T14:02:00.000Z' }),
			run({ planned: -1 }),
			run({ planned: undefined }),
			run({ slides: [] }),
			run({ slides: Array(1001).fill(slides[0]) }),
			run({ slides: [{ title: 'x'.repeat(201), seconds: 1 }] }),
			run({ slides: [{ title: 'a', seconds: 1.5 }] }),
			run({ slides: [{ title: 'a', seconds: NaN }] }),
			run({ slides: [null as never] })
		])
			expect(addRun(doc, 'ann', bad)).toBe(false);
		addRun(doc, 'ann', { ...run({ slides }), more: 'x' });
		expect(Object.keys(runs(doc, 'ann')[0]).sort()).toEqual(['at', 'id', 'planned', 'slides']);
	});
});

describe('routes', () => {
	let s: Server;
	beforeAll(async () => void (s = await start()), 60_000);
	afterAll(() => s.stop());

	test('for everybody who can open the document, and nobody else', async () => {
		const send = (user: string, method: string, path: string, body?: unknown) =>
			s.as(user)(path, {
				method,
				headers: { 'content-type': 'application/json' },
				...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) })
			});
		const { id } = await (await send('ann', 'POST', '/api/doc', { title: 'Talk' })).json();
		await send('ann', 'PUT', `/api/doc/${id}/member/ben`, { role: 'read' });
		const at = `/api/doc/${id}/runs`;
		const mine = run();
		expect((await send('ben', 'POST', at, mine)).status).toBe(200);
		expect(await (await send('ben', 'GET', at)).json()).toEqual([mine]);
		expect(await (await send('ann', 'GET', at)).json()).toEqual([]);
		for (const [m, p] of [
			['GET', at],
			['POST', at],
			['DELETE', `${at}/${mine.id}`]
		])
			expect((await send('eve', m, p, mine)).status).toBe(404);
		expect((await send('ben', 'POST', at, { x: 1 })).status).toBe(400);
		expect((await send('ben', 'POST', at, 'x'.repeat(1_000_001))).status).toBe(413);
		expect((await send('ann', 'DELETE', `${at}/${mine.id}`)).status).toBe(200);
		expect(await (await send('ben', 'GET', at)).json()).toEqual([mine]);
		// no longer theirs to open: not their own runs either
		await send('ann', 'DELETE', `/api/doc/${id}/member/ben`);
		expect((await send('ben', 'GET', at)).status).toBe(404);
	});
});
