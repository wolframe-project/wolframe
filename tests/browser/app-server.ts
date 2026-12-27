// The built app behind a proxy that signs everybody in, as Authelia does, for the browser tests.
import '../setup.ts';
import { mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, firefox, type Browser, type Page } from 'playwright-core';
import { start } from '../server.ts';
import { scratch } from '../setup.ts';

const kept = join(import.meta.dir, '../../bench/.cache/server');

export async function app() {
	const dir = scratch();
	// fonts, packages and dictionaries are downloaded once for all runs
	for (const d of ['fonts', 'packages', 'dictionaries']) {
		mkdirSync(join(kept, d), { recursive: true });
		symlinkSync(join(kept, d), join(dir, d));
	}
	const server = await start(
		{
			AUTHELIA_URL: 'http://auth.test',
			COMMONPLACE_URL: 'http://commonplace.test',
			ADMIN_GROUP: 'admins'
		},
		dir
	);
	const as = server.as('markus');
	/** One address for each person: whoever opens it is signed in under that name. */
	const others = new Map<string, ReturnType<typeof proxyFor>>();
	/** Requests that get this status instead of an answer, by a part of their address. */
	const blocked = new Map<string, number>();
	const proxyFor = (as: ReturnType<typeof server.as>, groups = 'users') =>
		Bun.serve({
			port: 0,
			hostname: '127.0.0.1',
			idleTimeout: 0,
			async fetch(req) {
				for (const [part, status] of blocked)
					if (req.url.includes(part)) return new Response('', { status });
				const u = new URL(req.url);
				const r = await as(u.pathname + u.search, {
					method: req.method,
					headers: {
						...Object.fromEntries([...req.headers].filter(([k]) => k !== 'host')),
						'remote-groups': groups
					},
					body: req.body ? await req.arrayBuffer() : undefined,
					signal: req.signal
				});
				const headers = new Headers(r.headers);
				headers.delete('content-encoding'); // fetch has unpacked it
				headers.delete('content-length');
				return new Response(r.body, { status: r.status, headers });
			}
		});
	const proxy = proxyFor(as);
	const address = (p: typeof proxy) => p.url.href.replace(/\/$/, '');
	return {
		url: address(proxy),
		urlOf(user: string) {
			if (!others.has(user))
				others.set(user, proxyFor(server.as(user), user === 'root' ? 'users,admins' : 'users'));
			return address(others.get(user)!);
		},
		blocked,
		server,
		as,
		/** A new document with these files; its id. */
		async doc(files: Record<string, string>, title = 'Test') {
			const { zip } = await import('../../src/lib/zip.ts');
			const bytes = zip(
				Object.entries(files).map(([path, s]) => ({ path, bytes: new TextEncoder().encode(s) }))
			);
			const r = await as(`/api/import?title=${encodeURIComponent(title)}`, {
				method: 'POST',
				body: bytes as Uint8Array<ArrayBuffer>,
				headers: { 'content-type': 'application/octet-stream' }
			});
			return ((await r.json()) as { id: string }).id;
		},
		async stop() {
			await Promise.all([proxy, ...others.values()].map((p) => p.stop(true)));
			await server.stop();
		}
	};
}
export type App = Awaited<ReturnType<typeof app>>;
export type Test = [name: string, run: (page: Page, app: App, browser: Browser) => Promise<void>];

/** Runs the tests in both browsers at once, or in the ones named on the command line. */
export async function run(tests: Test[], only = process.env.ONLY) {
	const a = await app();
	const wanted = process.argv.slice(2);
	const kinds = [firefox, chromium].filter((k) => !wanted.length || wanted.includes(k.name()));
	let bad = 0;
	await Promise.all(
		kinds.map(async (kind) => {
			const browser = await kind.launch();
			// nobody is new here: the offer of the tour would lie over what is tested
			const fresh = browser.newContext.bind(browser);
			browser.newContext = async (options) => {
				const context = await fresh(options);
				await context.addInitScript(() => {
					localStorage['wolframe:prefs'] ??= '{"toured":true}';
				});
				return context;
			};
			const left = tests.filter(([name]) => !only || name.includes(only));
			const one = async ([name, test]: Test) => {
				const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
				const page = await context.newPage();
				const errors: string[] = [];
				page.on('pageerror', (e) => errors.push(e.message));
				// this is where a browser reports what the content security policy blocked
				page.on('console', (m) => {
					if (/content.security.policy/i.test(m.text())) errors.push(m.text());
				});
				page.setDefaultTimeout(15_000);
				let timer: ReturnType<typeof setTimeout>;
				const late = new Promise<never>((_, no) => {
					timer = setTimeout(() => no(new Error('took over 45 s')), 45_000);
				});
				try {
					await Promise.race([test(page, a, browser), late]);
					if (errors.length) throw new Error('errors in the page');
					console.log(`ok    ${kind.name()}: ${name}`);
				} catch (e) {
					bad++;
					if (process.env.SHOTS)
						await page
							.screenshot({
								path: join(process.env.SHOTS, `${kind.name()} ${name.slice(0, 30)}.png`)
							})
							.catch(() => {});
					console.log(
						`FAIL  ${kind.name()}: ${name}\n${(e as Error).message.slice(0, 600)}\n${errors.join('\n')}`
					);
				}
				clearTimeout(timer!);
				await context.close();
			};
			// three at a time: each has a compiler of its own (LANES=1 on a busy computer)
			const lane = async () => {
				for (let t = left.shift(); t; t = left.shift()) await one(t);
			};
			await Promise.all(Array.from({ length: Number(process.env.LANES ?? 3) }, lane));
			await browser.close();
		})
	);
	await a.stop();
	process.exit(bad ? 1 : 0);
}
