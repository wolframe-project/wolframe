// Against the build: `bun run build` first.
import './setup.ts';
import { expect, test } from 'bun:test';

test('production does not start without PROXY_SECRET, and says why', async () => {
	const { PROXY_SECRET: _, ...env } = process.env;
	for (const NODE_ENV of ['production', undefined]) {
		const p = Bun.spawn(['bun', './build'], {
			env: { ...env, NODE_ENV, PORT: '0' } as Record<string, string>,
			stderr: 'pipe',
			stdout: 'pipe'
		});
		const late = setTimeout(() => p.kill(), 8000);
		const [code, err] = await Promise.all([p.exited, new Response(p.stderr).text()]);
		clearTimeout(late);
		expect(err).toContain('PROXY_SECRET');
		expect(code).toBeGreaterThan(0);
		expect(p.signalCode).toBeNull();
	}
}, 20_000);
