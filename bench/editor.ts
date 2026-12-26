// Measures the real editor in the built app: `bun bench/editor.ts [firefox|chromium] [thesis|slides] [end] [hint] [together] [plain]`.
// `together`: somebody else writes in the same file meanwhile, in a browser of their own.
// `end`: at the end of a paragraph, where a space changes nothing, and with code that is wrong until it is finished.
// `hint`: inside a call, with its parameters shown and the preview following the cursor.
// `plain`: without outline and spelling, to see what they cost.
// From a letter typed until the page with it is painted. Results go to docs/round-0.md by hand.
import { chromium, firefox } from 'playwright-core';
import { app } from '../tests/browser/app-server.ts';
import { slides, thesis } from './make-doc.ts';

const args = process.argv.slice(2);
const N = Number(process.env.N ?? 100);
const deck = args.includes('slides');
const files = Object.fromEntries(Object.entries(deck ? slides() : thesis()).map(([p, t]) => [p.slice(1), t]));
const end = args.includes('end');
const path = deck ? 'main.typ' : 'ch3.typ';

const here = files[path].indexOf('TYPEHERE') + 8;
const hint = args.includes('hint');
const CALL = '#link("x'; // (an empty address is an error)
if (hint) files[path] = `${files[path].slice(0, here)}${CALL}", [a])${files[path].slice(here)}`;
const at = end ? files[path].indexOf('\n', here) : here + (hint ? CALL.length : 0);
const a = await app();
const browser = await (args.includes('chromium') ? chromium : firefox).launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on('pageerror', (e) => console.log('page error', e.message));
if (args.includes('plain'))
	await page.addInitScript(() => localStorage.setItem('wolframe:prefs', '{"outline":false,"spelling":false}'));
const id = await a.doc(files);
await page.goto(`${a.url}/d/${id}`);
await page.waitForSelector('[data-page]', { timeout: 60_000 });
let other: Awaited<ReturnType<typeof chromium.launch>> | undefined;
if (args.includes('together')) {
	await a.as(`/api/doc/${id}/member/ana`, { method: 'PUT', body: '{"role":"write"}', headers: { 'content-type': 'application/json' } });
	other = await chromium.launch();
	const ana = await other.newPage();
	await ana.goto(`${a.urlOf('ana')}/d/${id}`);
	await ana.waitForSelector('[data-page]', { timeout: 60_000 });
	await ana.evaluate(
		({ path, at }) => {
			const ws = (document.querySelector('[data-workspace]') as any).workspace;
			ws.goto('/' + path, at);
			// about 200 letters a minute
			setInterval(() => document.execCommand('insertText', false, 'and so '[(ws.n = (ws.n ?? 0) + 1) % 7]), 300);
		},
		{ path, at: files[path].length }
	);
}
if (hint) {
	await page.evaluate(({ path, at }) => (document.querySelector('[data-workspace]') as any).workspace.goto('/' + path, at), { path, at });
	await page.waitForTimeout(500);
	await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+Shift+Space`);
	await page.waitForSelector('.cm-hint');
	await page.getByRole('button', { name: 'Follow the cursor' }).click();
}
const r = await page.evaluate(
	async ({ path, at, N, end }) => {
		const ws = (document.querySelector('[data-workspace]') as any).workspace;
		const sleep = (ms = 0) => new Promise((ok) => setTimeout(ok, ms));
		const done = async () => {
			await ws.compiler.idle();
			while (document.querySelector('[data-late]')) await sleep();
			await new Promise<void>((ok) => requestAnimationFrame(() => setTimeout(ok)));
		};
		await done();
		ws.goto('/' + path, at);
		await sleep(300);
		await ws.reveal(at - 2);
		await sleep(1000);
		let last = performance.now(), ticks: number[] = [];
		setInterval(() => (ticks.push(performance.now() - last - 4), (last = performance.now())), 4);
		const type = async (n: number) => {
			const out: number[] = [];
			const typed = (end ? ' and so we see #strong[that] it  works' : ' and so we see that it works').repeat(20);
			for (let i = 0; i < n; i++) {
				const t0 = performance.now();
				const text = ws.file.text, length = text.length;
				const before = ws.compiler.pages.map((p: any) => p.hash).join();
				document.execCommand('insertText', false, typed[i % typed.length]);
				// the editor hears of it a moment later
				for (let t = performance.now(); text.length === length && performance.now() - t < 50; ) await sleep(); // (a closing bracket is only stepped over)

				await done();
				out.push(performance.now() - t0);
				// a space at the end of a line changes nothing that can be seen
				if (ws.compiler.pages.map((p: any) => p.hash).join() === before) same++;
				await sleep(40); // what comes after a letter (colours, sending) belongs to it
			}
			return out;
		};
		let same = 0;
		await type(5);
		same = 0;
		ticks = [];
		const times = await type(N);
		const drawn = [...document.querySelectorAll('[data-page]')].filter((p) => p.shadowRoot!.querySelector('svg')).length;
		return { same, times, blocked: Math.max(...ticks), pages: ws.compiler.pages.length, drawn, typed: ws.file.text.toString().includes('that it works'), problems: ws.compiler.problems.length };
	},
	{ path, at, N, end }
);
if (hint && !(await page.locator('.cm-hint').count())) throw new Error('the hint is gone');
const s = r.times.toSorted((x, y) => x - y);
console.log(
	`${browser.browserType().name()} ${deck ? 'slides' : 'thesis'}${end ? ' at the end of a paragraph' : ''}, ${r.pages} pages (${r.drawn} drawn), n=${N}: median ${s[N >> 1].toFixed(0)}, p95 ${s[Math.floor(N * 0.95)].toFixed(0)}, slowest ${s.at(-1)!.toFixed(0)} ms | main thread blocked ≤ ${r.blocked.toFixed(0)} ms | page unchanged after ${r.same}, slowest ones ${r.times.map((t, i) => [Math.round(t), i]).toSorted((x, y) => y[0] - x[0]).slice(0, end ? 12 : 4).map(([t, i]) => `#${i} ${t}`).join(', ')}, problems ${r.problems}`
);
const t1 = performance.now();
await browser.close();
await other?.close();
const t2 = performance.now();
await a.stop();
console.log(`closing the browser ${(t2 - t1).toFixed(0)} ms, the server ${(performance.now() - t2).toFixed(0)} ms`);
process.exit(0);
