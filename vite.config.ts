import { execFileSync } from 'node:child_process';
import tailwindcss from '@tailwindcss/vite';
import adapter from '@sveltejs/adapter-bun';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

/** "cf773bd, 2026-12-26": what is said with feedback. In an image made without Git only the day. */
function build() {
	let commit = '';
	try {
		const args = ['describe', '--always', '--dirty', '--exclude', '*'];
		commit = execFileSync('git', args, { stdio: ['ignore', 'pipe', 'ignore'] })
			.toString()
			.trim();
	} catch {
		// said by the day alone
	}
	return [commit, new Date().toISOString().slice(0, 10)].filter(Boolean).join(', ');
}

export default defineConfig({
	define: { __BUILD__: JSON.stringify(build()) },
	plugins: [
		tailwindcss(),
		sveltekit({
			compilerOptions: {
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter({
				// takes half a minute; the tests go without
				precompress: !process.env.NO_PRECOMPRESS,
				// event streams are quiet for 30 s at a time; a ZIP may be large
				serverOptions: { idleTimeout: 255, maxRequestBodySize: 128 * 2 ** 20 }
			}),
			// Co-writers' content is drawn as SVG: nothing in it may run or load anything.
			// SvelteKit adds a nonce for its own start script.
			csp: {
				directives: {
					'default-src': ['self'],
					'script-src': ['self', 'wasm-unsafe-eval'],
					'style-src': ['self', 'unsafe-inline'],
					'img-src': ['self', 'data:', 'blob:'],
					'font-src': ['self', 'data:'],
					'frame-src': ['blob:'], // uploaded PDFs, see FileView.svelte
					'frame-ancestors': ['none']
				}
			}
		})
	]
});
