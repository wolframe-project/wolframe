// Throwaway: what the measurements run in.
let n = 0;
const wait = new Map<number, [(v: any) => void, (e: any) => void]>();
const worker = new Worker('/worker.js', { type: 'module' });
worker.onmessage = ({ data }) => {
	const [ok, no] = wait.get(data.id)!;
	wait.delete(data.id);
	if (data.error) no(new Error(data.error));
	else ok(data.value);
};
const call = (op: string, m: object = {}) =>
	new Promise<any>((ok, no) => {
		wait.set(++n, [ok, no]);
		worker.postMessage({ id: n, op, ...m });
	});
const painted = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r)));

let ticks: number[] = [];
let last = performance.now();
setInterval(() => {
	const now = performance.now();
	ticks.push(now - last - 4);
	last = now;
}, 4);

/** `?img`: as a picture (decoded off the main thread, and nothing in it can run), else inline. */
const asImage = location.search.includes('img');
let url = '';
async function draw(svg: string) {
	const box = document.getElementById('page')!;
	if (!asImage) return void (box.innerHTML = svg);
	const img = new Image();
	const old = url;
	img.src = url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
	await Promise.race([img.decode(), new Promise((_, no) => setTimeout(() => no(new Error('decode() hangs')), 3000))]);
	box.replaceChildren(img);
	if (old) URL.revokeObjectURL(old);
}

/** One edit, from sending it until the page with it is painted. */
async function edit(path: string, from: number, to: number, text: string, visible: number) {
	const t0 = performance.now();
	const r = await call('edit', { path, from, to, text, visible });
	const t1 = performance.now();
	if (!r.ok) throw new Error('did not compile');
	if (r.svg) await draw(r.svg);
	const t2 = performance.now();
	await painted();
	return { reply: t1 - t0, draw: t2 - t1, paint: performance.now() - t2, total: performance.now() - t0, compile: r.compileMs, svg: r.svgMs, changed: r.changed, drawn: !!r.svg };
}
/** The longest time the main thread was busy since the last call. */
const blocked = () => {
	const m = Math.max(0, ...ticks);
	ticks = [];
	return m;
};
Object.assign(window, { call, edit, blocked });
