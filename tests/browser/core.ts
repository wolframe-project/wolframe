// The compiler in real browsers: `bun tests/browser/core.ts [firefox|chromium]`, both without.
import '../setup.ts';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { deepEqual, equal, ok } from 'node:assert/strict';
import { join } from 'node:path';
import { chromium, firefox, type Page } from 'playwright-core';
import { build } from 'vite';
import { scratch } from '../setup.ts';

const root = join(import.meta.dir, '../..');
// downloads are kept between runs
process.env.DATA_DIR = join(root, 'bench/.cache/server');
const { dictionary, font, packageFile } = await import('../../src/lib/server/packages.ts');

const out = scratch();
await build({
	root,
	configFile: false,
	logLevel: 'error',
	plugins: [svelte({ configFile: false })],
	worker: { format: 'es' },
	publicDir: false,
	build: {
		outDir: out,
		emptyOutDir: true,
		target: 'esnext',
		rolldownOptions: {
			input: join(import.meta.dir, 'core-page.ts'),
			output: { entryFileNames: 'page.js' }
		}
	}
});

/** A font only the document has: DejaVu Sans Mono under a name of the same length. */
async function foobar() {
	const all = Buffer.from(await Bun.file((await font('DejaVuSansMono.ttf'))!).bytes());
	const [from, to] = ['DejaVu Sans Mono', 'Foobar Sans Mono'];
	for (const code of [
		(s: string) => Buffer.from(s, 'latin1'),
		(s: string) => Buffer.from(s, 'utf16le').swap16()
	])
		for (let i = -1; (i = all.indexOf(code(from), i + 1)) >= 0;) code(to).copy(all, i);
	return new Response(all);
}

const server = Bun.serve({
	port: 0,
	hostname: '127.0.0.1',
	async fetch(req) {
		const p = new URL(req.url).pathname;
		if (p === '/')
			return new Response('<!doctype html><script type="module" src="/page.js"></script>', {
				headers: { 'content-type': 'text/html' }
			});
		if (p === '/foo.ttf') return foobar();
		const [, dir, a, b] = p.split('/');
		const file =
			dir === 'fonts'
				? await font(a)
				: dir === 'packages'
					? await packageFile(a, b)
					: dir === 'dictionaries'
						? await dictionary(a)
						: join(out, p);
		return file && (await Bun.file(file).exists())
			? new Response(Bun.file(file))
			: new Response('Not found', { status: 404 });
	}
});

declare const t: any; // eslint-disable-line @typescript-eslint/no-explicit-any
const tests: [string, (page: Page) => Promise<void>][] = [
	[
		'spelling: the dictionaries come when they are needed, also after a crash',
		async (page) => {
			const got: string[] = [];
			page.on('request', (r) => {
				const p = new URL(r.url()).pathname;
				if (p.startsWith('/dictionaries/')) got.push(p.slice(14));
			});
			await page.evaluate(() => t.open({ 'main.typ': 'A huose, a colour, a Plattform' }));
			await page.evaluate(() => t.now());
			const wrong = async (n: number) => {
				await page.waitForFunction((n) => t.c.spelled >= n, n);
				return page.evaluate(async () => {
					await t.now();
					const all = await t.c.steady(() => t.c.misspelt('/main.typ', 0, 1000));
					const text = String(t.text('main.typ'));
					return all.map(([a, b]: number[]) => text.slice(a, b));
				});
			};
			const count = () => page.evaluate(() => t.c.spelled);
			deepEqual([await wrong(0), got], [[], []]);
			const n = await count();
			await page.evaluate(() => (t.c.spelling = true));
			deepEqual(await wrong(n + 2), ['huose', 'Plattform']);
			deepEqual(got.sort(), ['en-gb.aff', 'en-gb.dic', 'en.aff', 'en.dic']);
			deepEqual((await page.evaluate(() => t.c.suggest('huose')))[0], 'house');
			await page.evaluate(() => t.doc.getMap('words').set('huose', true));
			deepEqual(await wrong(n + 3), ['Plattform']);
			const m = await count();
			await page.evaluate(() => t.text('main.typ').insert(0, '#set text(lang: "de")\n'));
			// (its need for another one, and that one)
			deepEqual(await wrong(m + 2), []);
			equal(got.length, 6);
			const k = await count();
			await page.evaluate(() => t.workers.at(-1).dispatchEvent(new ErrorEvent('error')));
			deepEqual(await wrong(k + 3), []);
			await page.evaluate(() => t.text('main.typ').insert(30, 'Temperaturverteilugn '));
			deepEqual(await wrong(0), ['Temperaturverteilugn']);
			equal(got.length, 6);
		}
	],
	[
		'names, moved files, outline and words',
		async (page) => {
			await page.evaluate(() =>
				t.open({
					'main.typ': '#import "lib.typ": note\n🙂 #note[one two] @key\n#include "ch.typ"',
					'lib.typ': '#let note(body) = body',
					'ch.typ': '= Part\nthree',
					'refs.bib': '@book{key, title={x}}'
				})
			);
			await page.evaluate(() => t.now());
			const r = await page.evaluate(async () => ({
				named: await t.c.named('/main.typ', 30),
				rename: await t.c.rename('/main.typ', 30, 'box-of'),
				taken: await t.c.rename('/main.typ', 45, 'a b'),
				source: await t.c.rename('/main.typ', 45, 'k'),
				moved: await t.c.moved([['/ch.typ', '/a/ch.typ']]),
				outline: await t.c.outline(),
				words: await t.c.words('/main.typ', [[33, 40]])
			}));
			equal(r.named.name, 'note');
			equal(r.named.places.length, 3);
			deepEqual(r.rename.changes[0], { path: '/lib.typ', from: 5, to: 9, text: 'box-of' });
			equal(r.taken, 'invalid');
			equal(r.source.changes.length, 2);
			equal(r.moved[0].text, '"a/ch.typ"');
			deepEqual(r.outline, {
				headings: [{ path: '/ch.typ', pos: 0, level: 1, text: 'Part', words: 2 }],
				words: 4
			});
			equal(r.words, 2);
		}
	],
	[
		'compiles, and again after an edit',
		async (page) => {
			await page.evaluate(() => t.open({ 'main.typ': '= Hello' }));
			const a = await page.evaluate(() => t.now());
			equal(a.pages, 1);
			equal(a.failure, null);
			ok((await page.evaluate(() => t.c.svg(0))).startsWith('<svg'));
			const b = await page.evaluate(() => (t.text('main.typ').insert(2, 'x'), t.now()));
			ok(b.hashes[0] !== a.hashes[0]);
			const pdf = await page.evaluate(async () =>
				new TextDecoder().decode((await t.c.pdf()).slice(0, 5))
			);
			equal(pdf, '%PDF-');
		}
	],
	[
		'300 random edits: the core has the same text',
		async (page) => {
			await page.evaluate(() =>
				t.open({ 'main.typ': '#include "a/b.typ"\n', 'a/b.typ': 'Ä 😀 b', 'data.csv': '1,2\n' })
			);
			const all = await page.evaluate(() => t.random(300, ['main.typ', 'a/b.typ', 'data.csv']));
			for (const { p, core, ours } of all) equal(core, ours, p);
		}
	],
	[
		'half an emoji deleted or parted: still the same text',
		async (page) => {
			await page.evaluate(() => t.open({ 'main.typ': 'a😀b😀c' }));
			for (const f of ['x.insert(2, "-")', 'x.delete(5, 1)', 'x.insert(0, "z")']) {
				const [core, ours] = await page.evaluate(async (f) => {
					new Function('x', f)(t.text('main.typ'));
					await t.c.idle();
					return [await t.c.text('/main.typ'), t.text('main.typ').toString()];
				}, f);
				equal(core, ours, f);
			}
		}
	],
	[
		'a closing bracket typed over (deleted and put back in one step) changes no page',
		async (page) => {
			const text = '#strong[a]\n\n' + 'Some *more* text (here).\n\n#pagebreak()\n'.repeat(5);
			await page.evaluate((s) => t.open({ 'main.typ': s }), text);
			const before = await page.evaluate(() => t.now());
			const after = await page.evaluate(() => {
				const x = t.text('main.typ');
				t.doc.transact(() => (x.delete(9, 1), x.insert(9, ']')));
				return t.now();
			});
			deepEqual(after.hashes, before.hashes);
		}
	],
	[
		'an error keeps the pages',
		async (page) => {
			await page.evaluate(() => t.open({ 'main.typ': 'one #pagebreak() two' }));
			const a = await page.evaluate(() => t.now());
			equal(a.pages, 2);
			const b = await page.evaluate(() => (t.text('main.typ').insert(0, '#foo '), t.now()));
			equal(b.problems.join(), 'unknown variable: foo');
			equal(b.hashes.join(), a.hashes.join());
		}
	],
	[
		'files renamed, added and removed; the main file renamed',
		async (page) => {
			await page.evaluate(() => t.open({ 'main.typ': '#include "a.typ"' }));
			ok((await page.evaluate(() => t.now())).problems[0].includes('not found'));
			equal(
				(await page.evaluate(() => (t.add('b.typ', 'x'), t.rename('b.typ', 'a.typ'), t.now())))
					.problems.length,
				0
			);
			equal(
				(await page.evaluate(() => (t.rename('main.typ', 'thesis.typ'), t.now()))).problems.length,
				0
			);
			equal(await page.evaluate(() => t.c.text('/main.typ')), null);
			// edits after renaming go to the new name
			await page.evaluate(() => (t.text('a.typ').insert(0, 'y'), t.now()));
			equal(await page.evaluate(() => t.c.text('/a.typ')), 'yx');
			ok(
				(await page.evaluate(() => (t.remove('a.typ'), t.now()))).problems[0].includes('not found')
			);
		}
	],
	[
		'a font added and removed',
		async (page) => {
			await page.evaluate(() => t.open({ 'main.typ': '#set text(font: "Foobar Sans Mono")\nHi' }));
			const a = await page.evaluate(() => t.now());
			ok(a.problems[0].includes('unknown font family'));
			await page.evaluate(() => t.addBlob('fonts/foo.ttf', '/foo.ttf'));
			const b = await page.evaluate(() => t.now());
			equal(b.problems.length, 0);
			equal(await page.evaluate(() => t.workers.length), 1);
			await page.evaluate(() => t.remove('fonts/foo.ttf'));
			const c = await page.evaluate(() => t.now());
			ok(c.problems[0].includes('unknown font family'));
			equal(c.hashes.join(), a.hashes.join());
			equal(await page.evaluate(() => t.workers.length), 2);
		}
	],
	[
		'a package import, and one that does not exist',
		async (page) => {
			await page.evaluate(() =>
				t.open({ 'main.typ': '#import "@preview/example:0.1.0": add\n#add(1, 2)' })
			);
			equal((await page.evaluate(() => t.now())).problems.join(), '');
			await page.evaluate(() => t.add('x.typ', '#import "@preview/nope-nope:9.9.9": *'));
			const p = await page.evaluate(
				() => (t.text('main.typ').insert(0, '#include "x.typ"\n'), t.now())
			);
			ok(p.problems[0].includes('nope-nope'), p.problems[0]);
		}
	],
	[
		'questions; one about an older text is dropped',
		async (page) => {
			await page.evaluate(() => t.open({ 'main.typ': '#let abcd = 1\n#abc' }));
			await page.evaluate(() => t.now());
			const [from, items] = await page.evaluate(() => t.c.complete('/main.typ', 18, true));
			equal(from, 15);
			ok(items.some((i: { label: string }) => i.label === 'abcd'));
			equal(
				await page.evaluate(() => {
					const q = t.c.complete('/main.typ', 18, true);
					t.text('main.typ').insert(0, 'x');
					return q;
				}),
				null
			);
			ok((await page.evaluate(() => t.c.highlight('/main.typ', 0, 10))).length > 0);
			ok((await page.evaluate(() => t.c.fromCursor('/main.typ', 1))) !== null);
		}
	],
	[
		'a file that takes long to arrive does not hold up the rest',
		async (page) => {
			await page.evaluate(() => t.open({ 'main.typ': 'one' }));
			const a = await page.evaluate(() => t.now());
			await page.evaluate(async () => {
				t.hold = new Promise((ok) => (t.go = ok));
				await t.addBlob('foo.ttf', '/foo.ttf');
				t.text('main.typ').insert(0, '#set text(font: "Foobar Sans Mono")\n');
			});
			await page.waitForFunction(
				(h) => t.c.problems.length && t.c.pages[0].hash === h,
				a.hashes[0]
			);
			const b = await page.evaluate(() => (t.go(), t.now()));
			equal(b.problems.length, 0);
			ok(b.hashes[0] !== a.hashes[0]);
		}
	],
	[
		'a crash while the text has an error keeps the pages',
		async (page) => {
			await page.evaluate(() => t.open({ 'main.typ': 'one' }));
			const a = await page.evaluate(() => t.now());
			await page.evaluate(() => (t.text('main.typ').insert(0, '#foo '), t.now()));
			await page.evaluate(() =>
				t.workers.at(-1).dispatchEvent(new ErrorEvent('error', { message: 'boom' }))
			);
			const b = await page.evaluate(() => t.now());
			equal(b.problems.length, 1);
			equal(b.hashes.join(), a.hashes.join());
		}
	],
	[
		'after a crash it goes on, three times a minute',
		async (page) => {
			await page.evaluate(() => t.open({ 'main.typ': 'one' }));
			await page.evaluate(() => t.now());
			const crash = () =>
				t.workers.at(-1).dispatchEvent(new ErrorEvent('error', { message: 'boom' }));
			for (let i = 2; i <= 4; i++) {
				await page.evaluate(crash);
				const s = await page.evaluate(() => (t.text('main.typ').insert(0, 'x'), t.now()));
				equal(s.failure, null);
				equal(s.pages, 1);
				equal(await page.evaluate(() => t.workers.length), i);
				equal(await page.evaluate(() => t.c.text('/main.typ')), 'x'.repeat(i - 1) + 'one');
			}
			await page.evaluate(crash);
			const s = await page.evaluate(() => t.now());
			ok(s.failure.includes('boom'));
			equal(await page.evaluate(() => t.c.busy), false);
			equal(s.pages, 1);
			equal(await page.evaluate(() => t.c.complete('/main.typ', 0, true)), null);
			await page.evaluate(() => t.c.restart());
			equal((await page.evaluate(() => t.now())).failure, null);
		}
	]
];

const wanted = process.argv.slice(2);
const kinds = [firefox, chromium].filter((k) => !wanted.length || wanted.includes(k.name()));
let bad = 0;
await Promise.all(
	kinds.map(async (kind) => {
		const browser = await kind.launch();
		for (const [name, run] of tests) {
			const page = await browser.newPage();
			const errors: string[] = [];
			page.on('pageerror', (e) => errors.push(e.message));
			page.setDefaultTimeout(20_000);
			await page.goto(server.url.href);
			await page.waitForFunction(() => 't' in window);
			const late = new Promise<never>((_, no) =>
				setTimeout(() => no(new Error('took over 25 s')), 25_000)
			);
			try {
				await Promise.race([run(page), late]);
				equal(errors.join('\n'), '');
				console.log(`ok    ${kind.name()}: ${name}`);
			} catch (e) {
				bad++;
				console.log(`FAIL  ${kind.name()}: ${name}\n${(e as Error).message}\n${errors.join('\n')}`);
			}
			await page.close();
		}
		await browser.close();
	})
);
await server.stop(true);
process.exit(bad ? 1 : 0);
