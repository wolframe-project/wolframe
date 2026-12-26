import './setup.ts';
import { FONTS } from '../src/lib/fonts.ts';
import { DATA_DIR } from '../src/lib/server/db.ts';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, readdirSync, rmSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { dictionary, font, index, packageFile, Unavailable } from '../src/lib/server/packages.ts';

const real = globalThis.fetch;
let asked: string[] = [];
let answer: (url: string) => Response | Promise<Response>;
beforeEach(() => {
	asked = [];
	answer = () => new Response('bytes');
	globalThis.fetch = (async (url: string) => {
		asked.push(String(url));
		await Bun.sleep(5);
		return answer(String(url));
	}) as unknown as typeof fetch;
	for (const d of ['packages', 'fonts', 'dictionaries'])
		rmSync(join(DATA_DIR, d), { recursive: true, force: true });
});
afterEach(() => {
	globalThis.fetch = real;
});
const text = async (p: Promise<string | null>) => Bun.file((await p)!).text();
const kept = (d: string) => (existsSync(join(DATA_DIR, d)) ? readdirSync(join(DATA_DIR, d)) : []);

test('a package is downloaded once, also when two ask at once', async () => {
	const ask = () => text(packageFile('preview', 'cetz-0.4.2.tar.gz'));
	expect(await Promise.all([ask(), ask()])).toEqual(['bytes', 'bytes']);
	expect(await ask()).toBe('bytes');
	expect(asked).toEqual(['https://packages.typst.org/preview/cetz-0.4.2.tar.gz']);
	expect(kept('packages')).toEqual(['cetz-0.4.2.tar.gz']);
});
test('anything else is not asked for', async () => {
	for (const [ns, f] of [
		['local', 'cetz-0.4.2.tar.gz'],
		['preview', 'cetz-0.4.tar.gz'],
		['preview', 'Cetz-0.4.2.tar.gz'],
		['preview', '../../wolframe.db'],
		['preview', '../x-0.4.2.tar.gz'],
		['preview', 'cetz-0.4.2.tar.gz.part'],
		['preview', 'index.json']
	])
		expect(await packageFile(ns, f)).toBeNull();
	expect(asked).toEqual([]);
});
test('a package that does not exist: null, and asked again later', async () => {
	answer = () => new Response('', { status: 404 });
	expect(await packageFile('preview', 'nope-1.0.0.tar.gz')).toBeNull();
	answer = () => new Response('now');
	expect(await text(packageFile('preview', 'nope-1.0.0.tar.gz'))).toBe('now');
});
test('no answer, or half of one: Unavailable, nothing kept', async () => {
	const half = () =>
		new Response(
			new ReadableStream({
				start(c) {
					c.enqueue(new Uint8Array(10));
					c.error(new Error('cut'));
				}
			})
		);
	for (const a of [
		() => Promise.reject(new TypeError('network')),
		() => new Response('', { status: 503 }),
		half
	]) {
		answer = a;
		await expect(packageFile('preview', 'cetz-0.4.2.tar.gz')).rejects.toBeInstanceOf(Unavailable);
		expect(kept('packages').filter((f) => !f.endsWith('.part'))).toEqual([]);
	}
	answer = () => new Response('bytes');
	expect(await text(packageFile('preview', 'cetz-0.4.2.tar.gz'))).toBe('bytes');
});
test('fonts: from the list only, kept', async () => {
	expect(FONTS).toHaveLength(17);
	expect(await text(font('NewCMMath-Regular.otf'))).toBe('bytes');
	await font('NewCMMath-Regular.otf');
	expect(asked).toHaveLength(1);
	expect(asked[0]).toContain('typst-assets@v0.15.1/files/fonts/NewCMMath-Regular.otf');
	expect(await font('Other.otf')).toBeNull();
	expect(await font('../wolframe.db')).toBeNull();
});

const list = (...v: [string, string][]) =>
	JSON.stringify(
		v.map(([name, version]) => ({ name, version, description: `about ${name}`, authors: ['x'] }))
	);
test('the index has the newest version of each package', async () => {
	answer = () =>
		new Response(list(['b', '0.9.0'], ['b', '0.10.0'], ['b', '0.2.0'], ['a', '1.0.0']));
	expect(await index()).toEqual([
		{ name: 'a', version: '1.0.0', description: 'about a' },
		{ name: 'b', version: '0.10.0', description: 'about b' }
	]);
});
test('the index is refreshed daily; an old one is better than none', async () => {
	const file = join(DATA_DIR, 'packages', 'index.json');
	const age = (hours: number) => {
		const t = Date.now() / 1000 - hours * 3600;
		utimesSync(file, t, t);
	};
	answer = () => new Response(list(['a', '1.0.0']));
	await index();
	age(23);
	answer = () => new Response(list(['a', '2.0.0']));
	expect((await index())[0].version).toBe('1.0.0');
	age(25);
	expect((await index())[0].version).toBe('2.0.0');
	for (const bad of [() => new Response('', { status: 500 }), () => new Response('<html>')]) {
		age(25);
		answer = bad;
		expect((await index())[0].version).toBe('2.0.0');
	}
	// down: not everyone who asks waits for it again
	const n = asked.length;
	await index();
	expect(asked.length).toBe(n);
});
test('no index at all: Unavailable', async () => {
	answer = () => new Response('', { status: 500 });
	await expect(index()).rejects.toBeInstanceOf(Unavailable);
});
test('dictionaries', async () => {
	for (const f of ['fr.dic', 'de.json', 'de', '../de.dic', 'constructor.dic'])
		expect(await dictionary(f)).toBeNull();
	expect(asked).toEqual([]);
	expect(await text(dictionary('en-gb.aff'))).toBe('bytes');
	expect(await text(dictionary('en-gb.aff'))).toBe('bytes');
	expect(asked).toEqual(['https://cdn.jsdelivr.net/npm/dictionary-en-gb@3.0.0/index.aff']);
});
