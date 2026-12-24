// Starts the built app (built again when the source is newer).
import { existsSync, statSync } from 'node:fs';
import { Glob } from 'bun';
import { scratch } from './setup.ts';

const root = `${import.meta.dir}/..`;
const SECRET = 'test-secret';

let ready: Promise<void> | undefined;
const build = () =>
	(ready ??= (async () => {
		const at = existsSync(`${root}/build/index.js`)
			? statSync(`${root}/build/index.js`).mtimeMs
			: 0;
		const files = [
			...new Glob('{src,static}/**/*').scanSync(root),
			'vite.config.ts',
			'bun.lock',
			'core/pkg/wolframe_core_bg.wasm'
		];
		if (files.every((f) => statSync(`${root}/${f}`).mtimeMs < at)) return;
		const p = Bun.spawn(['bun', 'run', 'build'], {
			cwd: root,
			env: { ...process.env, DATA_DIR: scratch(), NO_PRECOMPRESS: '1' },
			stdout: 'pipe',
			stderr: 'pipe'
		});
		const [out, err] = await Promise.all([
			new Response(p.stdout).text(),
			new Response(p.stderr).text()
		]);
		if (await p.exited) throw new Error(`build failed\n${out}\n${err}`);
	})());

export async function start(env: Record<string, string> = {}, dir = scratch()) {
	await build();
	const free = Bun.serve({ port: 0, fetch: () => new Response() });
	const port = free.port;
	await free.stop(true);
	const run = async () => {
		const p = Bun.spawn(['bun', './build'], {
			cwd: root,
			env: {
				...process.env,
				NODE_ENV: 'production',
				PROXY_SECRET: SECRET,
				DATA_DIR: dir,
				PORT: String(port),
				HOST: '127.0.0.1',
				...env
			},
			stdout: 'ignore',
			stderr: 'inherit'
		});
		for (let i = 0; ; i++) {
			if (p.exitCode !== null || i > 200) throw new Error('the server did not start');
			if (await fetch(url).catch(() => null)) return p;
			await Bun.sleep(25);
		}
	};
	const url = `http://127.0.0.1:${port}`;
	let p = await run();
	return {
		url,
		dir,
		/** Requests as this user; null = nobody is signed in. */
		as:
			(user: string | null) =>
			(path: string, init: RequestInit = {}) =>
				fetch(url + path, {
					redirect: 'manual',
					...init,
					headers: {
						...(user ? { 'remote-user': user, 'x-proxy-secret': SECRET } : {}),
						// as our pages do: without one SvelteKit takes it for a form from another site
						...(init.method && init.method !== 'GET' ? { 'content-type': 'application/json' } : {}),
						...(init.headers as Record<string, string>)
					}
				}),
		async stop() {
			p.kill();
			await p.exited;
		},
		async restart(signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM') {
			p.kill(signal);
			await p.exited;
			p = await run();
		}
	};
}
export type Server = Awaited<ReturnType<typeof start>>;
