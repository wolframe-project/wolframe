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
/** Makes `a` equal to `b`, keeping every element that is the same. */
function patch(a: Element, b: Element) {
	if (a.tagName !== b.tagName || !a.children.length || !b.children.length) return void a.replaceWith(b);
	for (const { name } of [...a.attributes]) if (!b.hasAttribute(name)) a.removeAttribute(name);
	for (const { namespaceURI, name, value } of [...b.attributes]) if (a.getAttribute(name) !== value) a.setAttributeNS(namespaceURI, name, value);
	const x = [...a.children], y = [...b.children];
	let i = 0, j = 0;
	while (i < x.length && i < y.length && x[i].isEqualNode(y[i])) i++;
	while (j < x.length - i && j < y.length - i && x[x.length - 1 - j].isEqualNode(y[y.length - 1 - j])) j++;
	const olds = x.slice(i, x.length - j), news = y.slice(i, y.length - j);
	if (olds.length === news.length) olds.forEach((o, k) => patch(o, news[k]));
	else {
		const before = x[x.length - j] ?? null;
		for (const o of olds) o.remove();
		for (const n of news) a.insertBefore(n, before);
	}
}
/** `?patch`: only what changed is replaced. */
const patching = location.search.includes('patch');
async function draw(svg: string) {
	const box = document.getElementById('page')!;
	if (patching) {
		const next = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
		return box.firstElementChild ? patch(box.firstElementChild, next) : box.replaceChildren(next);
	}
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
/** Is what's shown the same as the page drawn afresh? */
const same = async (page: number) => {
	const fresh = new DOMParser().parseFromString(await call('svg', { page }), 'image/svg+xml').documentElement;
	const find = (a: Element, b: Element, at: string): string => {
		if (a.isEqualNode(b)) return 'same';
		for (let i = 0; i < Math.max(a.children.length, b.children.length); i++) {
			if (!a.children[i] || !b.children[i]) return `${at}: ${a.children.length} children, should be ${b.children.length}`;
			if (!a.children[i].isEqualNode(b.children[i])) return find(a.children[i], b.children[i], `${at}/${a.children[i].tagName}[${i}]`);
		}
		const show = (e: Element) => [...e.attributes].map((x) => `${x.namespaceURI ?? ''}|${x.name}=${x.value.slice(0, 60)}`).join(' ');
		return `${at}: ${show(a)} <> ${show(b)}`;
	};
	return find(document.getElementById('page')!.firstElementChild!, fresh, 'svg');
};
Object.assign(window, { call, edit, blocked, same });
