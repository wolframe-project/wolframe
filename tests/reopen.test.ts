import './setup.ts';
import { expect, test } from 'bun:test';

/** Runs in a process of its own, so the database is really opened again. */
async function run(code: string) {
	const p = Bun.spawn(['bun', '-e', code], {
		cwd: `${import.meta.dir}/..`,
		env: process.env,
		stderr: 'inherit'
	});
	const out = await new Response(p.stdout).text();
	expect(await p.exited).toBe(0);
	return out.trim();
}

test('after the server went away at once, text and search are there', async () => {
	const id = await run(`
		import { create, list } from './src/lib/server/docs.ts';
		import { addText } from './src/lib/project.ts';
		console.log(create('ana', 'T', (d) => addText(d, 'main.typ', 'unindexed quagga')));
		process.exit(0);
	`);
	const out = await run(`
		import * as Y from 'yjs';
		import { catchUpSearch, find, state } from './src/lib/server/docs.ts';
		import { files } from './src/lib/project.ts';
		const d = new Y.Doc(); Y.applyUpdate(d, state('${id}').update);
		catchUpSearch();
		console.log(files(d)[0].text + '|' + find('ana', 'quagga').map((h) => h.id));
		process.exit(0);
	`);
	expect(out).toBe(`unindexed quagga|${id}`);
});
