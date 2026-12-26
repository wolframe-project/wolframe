import './setup.ts';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Unavailable } from '../src/lib/server/packages.ts';
import { look, source, TooOften } from '../src/lib/server/sources.ts';

const real = globalThis.fetch;
let asked: { url: string; headers: Record<string, string> }[] = [];
let answer: () => Response | Promise<Response>;
let running = 0;
let most = 0;
const work = (title: string) => ({ title: [title], author: [{ family: 'A', given: 'B' }] });
const items = (...all: unknown[]) => Response.json({ message: { items: all } });
beforeEach(() => {
	asked = [];
	most = 0;
	answer = () => items(work('T'));
	globalThis.fetch = (async (url: string, o: { headers: Record<string, string> }) => {
		asked.push({ url: String(url), headers: o.headers });
		most = Math.max(most, ++running);
		await Bun.sleep(5);
		running--;
		return answer();
	}) as unknown as typeof fetch;
});
afterEach(() => {
	globalThis.fetch = real;
});

test('asks for what was typed, and for nobody by name', async () => {
	expect((await look('ann', '  heat &rows=99  plates ')).map((s) => s.title)).toEqual(['T']);
	const u = new URL(asked[0].url);
	expect(u.origin + u.pathname).toBe('https://api.crossref.org/works');
	expect(u.searchParams.get('query.bibliographic')).toBe('heat &rows=99 plates');
	expect(u.searchParams.get('rows')).toBe('8');
	expect(JSON.stringify(asked)).not.toMatch(/ann|mailto|@/);
});
test('a DOI, however it is written', async () => {
	answer = () => Response.json({ message: work('One') });
	for (const q of ['10.1000/a(b)c/../d', 'https://doi.org/10.1000/x?y', 'see doi:10.1000/z.'])
		expect((await look('doi', q))[0].title).toBe('One');
	expect(asked.map((a) => a.url)).toEqual(
		['10.1000%2Fa(b)c%2F..%2Fd', '10.1000%2Fx%3Fy', '10.1000%2Fz'].map(
			(d) => `https://api.crossref.org/works/${d}`
		)
	);
	answer = () => new Response('Resource not found.', { status: 404 });
	expect(await look('doi', '10.1000/none')).toEqual([]);
});
test('the same is asked once, a failure again', async () => {
	await Promise.all([look('a', 'same thing'), look('b', 'same  thing ')]);
	await look('c', 'same thing');
	expect(asked).toHaveLength(1);
	for (const bad of [
		() => new Response('', { status: 503 }),
		() => new Response('<html>'),
		() => Promise.reject(new TypeError('network'))
	]) {
		answer = bad;
		expect(look('a', 'fails')).rejects.toThrow(Unavailable);
		await Bun.sleep(20);
	}
	answer = () => items(work('Now'));
	expect((await look('a', 'fails'))[0].title).toBe('Now');
	expect(await look('a', 'ab')).toEqual([]);
});
test('a few at once, and not without end', async () => {
	const all = Array.from({ length: 30 }, (_, i) => look('eve', `query ${i}`));
	expect(look('eve', 'one more')).rejects.toThrow(TooOften);
	await Promise.all(all);
	expect(most).toBeLessThanOrEqual(3);
	expect(await look('bob', 'one more')).toHaveLength(1);
});
test('whatever they answer', () => {
	const names = ['TURING', 'NG', 'LÉVY-BRUHL', 'McDonald'].map((family) => ({
		family,
		given: 'A'
	}));
	expect(source({ title: 'x', author: names })?.authors.map((a) => a.family)).toEqual([
		'Turing',
		'NG',
		'Lévy-Bruhl',
		'McDonald'
	]);
	expect(source({ title: ['<i>E. coli</i> &amp; a\n <b>b</b> 1 < 2\u0000'] })?.title).toBe(
		'E. coli & a b 1 < 2'
	);
	for (const v of [null, 1, 'x', [], {}, { title: [] }, { title: [{}] }])
		expect(source(v)).toBeNull();
	expect(
		source({
			title: 'x',
			author: [null, 5, { name: 'WHO' }, { family: 'A', given: 7 }],
			issued: { 'date-parts': [[null]] },
			ISBN: 'no',
			volume: 3
		})
	).toMatchObject({
		authors: [
			{ family: 'WHO', given: '' },
			{ family: 'A', given: '7' }
		],
		year: '',
		volume: '3'
	});
});
