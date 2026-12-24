// Measures the core in a headless browser: `bun bench/run.ts [chromium|firefox|webkit] [thesis|slides] [img|patch] [memory]`.
// Results go to docs/round-0.md by hand.
import { chromium, firefox, webkit } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { thesis, slides } from './make-doc.ts';

const args = process.argv.slice(2);
const kind = args.includes('firefox') ? firefox : args.includes('webkit') ? webkit : chromium;
const files = args.includes('slides') ? slides() : thesis();
const path = args.includes('slides') ? '/main.typ' : '/ch3.typ';

const root = new URL('..', import.meta.url).pathname;
const CACHE = `${root}bench/.cache/`;
mkdirSync(CACHE, { recursive: true });
/** A download, kept on disk. */
async function cached(name: string, url: string) {
	const file = CACHE + name.replaceAll('/', '_');
	if (!existsSync(file)) {
		const r = await fetch(url);
		if (!r.ok) return null;
		await Bun.write(file, await r.arrayBuffer());
	}
	return Bun.file(file);
}
const FONTS = ['LibertinusSerif-Regular', 'LibertinusSerif-Italic', 'LibertinusSerif-Bold', 'LibertinusSerif-BoldItalic', 'NewCMMath-Regular']
	.map((f) => `${f}.otf`).concat('DejaVuSansMono.ttf');

const built = await Bun.build({ entrypoints: [`${root}bench/page.ts`, `${root}bench/worker.ts`], target: 'browser' });
if (!built.success) throw new AggregateError(built.logs);
const js = Object.fromEntries(built.outputs.map((o) => ['/' + o.path.split('/').pop(), o]));

const server = Bun.serve({
	port: 0,
	hostname: '127.0.0.1',
	async fetch(req) {
		const p = new URL(req.url).pathname;
		if (p === '/') return new Response('<!doctype html><div id="page"></div><script type="module" src="/page.js"></script>', { headers: { 'content-type': 'text/html' } });
		if (js[p]) return new Response(js[p]);
		if (p === '/core.wasm') return new Response(Bun.file(`${root}core/pkg/wolframe_core_bg.wasm`), { headers: { 'content-type': 'application/wasm' } });
		const font = /^\/fonts\/([\w-]+\.\w+)$/.exec(p)?.[1];
		const pkg = /^\/packages\/preview\/([\w.-]+\.tar\.gz)$/.exec(p)?.[1];
		const f = font ? await cached(font, `https://cdn.jsdelivr.net/gh/typst/typst-assets@v0.15.1/files/fonts/${font}`)
			: pkg ? await cached(pkg, `https://packages.typst.org/preview/${pkg}`) : null;
		return f ? new Response(f) : new Response('Not found', { status: 404 });
	}
});

const q = (xs: number[], p: number) => xs.toSorted((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))];
const stats = (xs: number[]) => `median ${q(xs, 0.5).toFixed(0)}, p95 ${q(xs, 0.95).toFixed(0)}, slowest ${Math.max(...xs).toFixed(0)} ms`;

const browser = await kind.launch();
try {
	const page = await browser.newPage();
	page.on('pageerror', (e) => console.log('page error', e.message));
	page.on('console', (m) => m.type() === 'error' && console.log('console', m.text()));
	await page.goto(`http://127.0.0.1:${server.port}/${args.includes('img') ? '?img' : args.includes('patch') ? '?patch' : ''}`);
	const first = await page.evaluate((m) => (window as any).call('init', m), { fonts: FONTS, files, age: Number(process.env.CACHE_AGE ?? 0) });
	console.log(kind.name(), browser.version(), JSON.stringify(first));
	if (!first.ok) process.exit(1);
	const at = files[path].indexOf('TYPEHERE') + 'TYPEHERE'.length;
	const [place] = await page.evaluate((m) => (window as any).call('where', m), { path, pos: at - 2 });
	console.log(`typing on page ${place.page + 1} of ${first.pages}`);

	const run = (n: number, mode: 'type' | 'heading') =>
		page.evaluate(
			async ({ path, at, visible, n, mode }) => {
				const w = window as any;
				const out: any[] = [];
				w.blocked();
				const typed = ' and so we see that it works'.repeat(20);
				for (let i = 0; i < n; i++)
					if (mode === 'type') out.push(await w.edit(path, at + i, at + i, typed[i % typed.length], visible));
					else {
						const h = `\n\n== New heading ${i}\n\n`;
						out.push(await w.edit(path, at, at, h, visible));
						out.push(await w.edit(path, at, at + h.length, '', visible));
					}
				// leave the text as it was
				if (mode === 'type') await w.edit(path, at, at + n, '', visible);
				return { out, blocked: w.blocked() };
			},
			{ path, at, visible: place.page, n, mode }
		);
	const show = (name: string, { out, blocked }: { out: any[]; blocked: number }) =>
		console.log(`${name} (${out.length}): ${stats(out.map((o) => o.total))} | compile ${stats(out.map((o) => o.compile))} | svg ${stats(out.map((o) => o.svg))} | reply ${q(out.map((o) => o.reply), 0.5).toFixed(0)}, draw ${q(out.map((o) => o.draw), 0.5).toFixed(0)}, paint ${q(out.map((o) => o.paint), 0.5).toFixed(0)} | pages changed ${q(out.map((o) => o.changed), 0.5)}, drawn ${out.filter((o) => o.drawn).length} | main thread blocked ≤ ${blocked.toFixed(0)} ms | over 200 ms: ${out.flatMap((o, i) => (o.total > 200 ? [`#${i} draw ${o.draw.toFixed(0)} paint ${o.paint.toFixed(0)} reply ${o.reply.toFixed(0)}`] : [])).join('; ') || 'none'}`);

	if (args.includes('memory')) {
		const mb = async () => ((await page.evaluate(() => (window as any).call('memory'))) / 2 ** 20).toFixed(0);
		console.log(`memory: start ${await mb()} MB`);
		for (let i = 1; i <= 10; i++) {
			await run(100, 'type');
			console.log(`memory: ${i * 100} edits ${await mb()} MB`);
		}
		// code that stays wrong: no page changes, so the cache is hardly ever cleared
		for (let i = 0; i < 300; i++) {
			await page.evaluate((m) => (window as any).call('edit', m), { path, from: at + i, to: at + i, text: i ? 'x' : '#', visible: 0 });
			if (i % 100 === 99) console.log(`memory: ${i + 1} edits with an error ${await mb()} MB`);
		}
	} else {
		await run(5, 'type');
		show('typing', await run(Number(process.env.N ?? 200), 'type'));
		show('new heading', await run(10, 'heading'));
		if (args.includes('patch'))
			console.log('patched page = page drawn afresh, after each of 60 edits:', await page.evaluate(async ({ path, at, visible }) => {
				const w = window as any;
				const texts = ['x', ' some words', '\n\n', '$ sum_(i=1)^n i^2 $', '\n\n== Heading\n\n', ' *bold* _it_'];
				const bad = new Set<string>();
				for (let i = 0; i < 60; i++) {
					const t = texts[(i >> 1) % texts.length];
					await w.edit(path, at, i % 2 ? at + t.length : at, i % 2 ? '' : t, visible);
					const r = await w.same(visible);
					if (r !== 'same') bad.add(r);
				}
				return bad.size ? [...bad].slice(0, 3) : 'same';
			}, { path, at, visible: place.page }));
		const ask = (op: string, m: object = {}) => page.evaluate(([op, m]) => (window as any).call(op, m), [op, m] as const);
		console.log('completion', JSON.stringify(await ask('complete', { path, pos: at })));
		console.log('highlight 5,000 characters', JSON.stringify(await ask('highlight', { path, from: 0, to: 5000 })));
		console.log('pdf', JSON.stringify(await ask('pdf')));
	}
} finally {
	await browser.close();
	server.stop(true);
}
