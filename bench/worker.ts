// Throwaway: the core in a worker, one request at a time.
// @ts-expect-error built by scripts/build-core.sh
import init, { Core } from '../core/pkg/wolframe_core.js';

Object.assign(globalThis, {
	wolframeFetch(url: string) {
		const x = new XMLHttpRequest();
		x.open('GET', url, false);
		x.responseType = 'arraybuffer';
		x.send();
		return x.status === 200 ? new Uint8Array(x.response) : undefined;
	}
});

let core: any, wasm: any;
let hashes: string[] = [];
const ops: Record<string, (m: any) => any> = {
	async init({ fonts, files, age }) {
		const t0 = performance.now();
		wasm = await init({ module_or_path: '/core.wasm' });
		const t1 = performance.now();
		core = new Core();
		if (age) core.setCacheAge?.(age);
		for (const f of fonts)
			core.addFont(new Uint8Array(await (await fetch(`/fonts/${f}`)).arrayBuffer()));
		const enc = new TextEncoder();
		for (const [p, text] of Object.entries(files)) core.setFile(p, enc.encode(text as string));
		const t2 = performance.now();
		const r = core.compile();
		hashes = r.pages.map((p: any) => p.hash);
		return { wasmMs: t1 - t0, fontMs: t2 - t1, compileMs: performance.now() - t2, pages: r.pages.length, ok: r.ok, diagnostics: r.diagnostics.slice(0, 3) };
	},
	where: ({ path, pos }) => core.jumpFromCursor(path, pos),
	svg: ({ page }) => core.pageSvg(page),
	edit({ path, from, to, text, visible }) {
		const t0 = performance.now();
		core.edit(path, from, to, text);
		const r = core.compile();
		const t1 = performance.now();
		const changed = r.pages.filter((p: any, i: number) => p.hash !== hashes[i]).length;
		const svg = r.pages[visible]?.hash !== hashes[visible] ? core.pageSvg(visible) : null;
		hashes = r.pages.map((p: any) => p.hash);
		return { ok: r.ok, svg, changed, compileMs: t1 - t0, svgMs: performance.now() - t1 };
	},
	complete({ path, pos }) {
		const t0 = performance.now();
		const n = core.complete(path, pos, true)?.[1].length ?? 0;
		return { n, ms: performance.now() - t0 };
	},
	highlight({ path, from, to }) {
		const t0 = performance.now();
		const n = core.highlight(path, from, to).length;
		return { n, ms: performance.now() - t0 };
	},
	pdf() {
		const t0 = performance.now();
		return { bytes: core.pdf().length, ms: performance.now() - t0 };
	},
	memory: () => wasm.memory.buffer.byteLength
};
let queue = Promise.resolve();
onmessage = ({ data }) => {
	queue = queue.then(async () => {
		try {
			postMessage({ id: data.id, value: await ops[data.op](data) });
		} catch (e) {
			postMessage({ id: data.id, error: String(e) });
		}
	});
};
