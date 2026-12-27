// The core in a worker: compiling blocks, and so does fetching a package. Messages are answered one
// after the other, in the order they came.
import init, { Core } from '../../../core/pkg/wolframe_core.js';
import { FONTS } from '../fonts.ts';
import type { Compiled, TableOp } from './types.ts';

let importer = ''; // the id of the document, which decides what it may import
let missing = 0; // when a package last couldn't be fetched
const live = new Map<string, string | null>(); // see `Compiled.live`
const trash = new Map<string, Compiled['trash'][string]>();
Object.assign(globalThis, {
	/** Called by the core, which can't wait for a promise. */
	wolframeFetch(url: string) {
		const x = new XMLHttpRequest();
		let status = 0;
		const own = /^\/packages\/(?!preview\/)(.+)-(.+)\.tar\.gz$/.exec(url);
		const spec = own && `@${own[1]}:${own[2]}`;
		if (spec) {
			live.set(spec, null);
			trash.delete(spec);
		}
		try {
			x.open('GET', own && importer ? `${url}?doc=${importer}` : url, false);
			x.responseType = 'arraybuffer';
			x.send();
			status = x.status;
			if (x.status === 200) {
				const state = x.getResponseHeader('x-working-copy');
				if (spec && state) live.set(spec, state);
				else if (spec) live.delete(spec);
				const until = x.getResponseHeader('x-trashed-until');
				if (spec && until) trash.set(spec, { until, doc: x.getResponseHeader('x-document') });
				return new Uint8Array(x.response);
			}
		} catch {
			// no connection, or not signed in any more
		}
		missing = Date.now();
		postMessage({ id: 0, failed: [url, status] } satisfies Reply);
	}
});

let core: Core;
const start = (async () => {
	const get = async (f: string) => {
		const r = await fetch(`/fonts/${f}`);
		if (!r.ok) throw new Error(`The font ${f} could not be loaded.`);
		return new Uint8Array(await r.arrayBuffer());
	};
	const [fonts] = await Promise.all([Promise.all(FONTS.map(get)), init()]);
	core = new Core();
	for (const f of fonts) core.addFont(f);
})();
start.catch(() => {}); // told to whoever asks first

const ops = {
	importFor: (doc: string) => void (importer = doc),
	addFont: (data: Uint8Array) => core.addFont(data),
	setFile: (path: string, data: Uint8Array) => core.setFile(path, data),
	removeFile: (path: string) => core.removeFile(path),
	setMain: (path: string) => core.setMain(path),
	edit: (path: string, from: number, to: number, text: string) => core.edit(path, from, to, text),
	compile(): Compiled {
		// they may be reachable again
		if (missing && Date.now() - missing > 5000) {
			missing = 0;
			for (const [spec, state] of live) if (state === null) live.delete(spec);
			core.retryPackages();
		}
		const done: Compiled = core.compile();
		const used = <T>(all: Map<string, T>) =>
			Object.fromEntries([...all].filter(([spec]) => done.packages.includes(spec)));
		return { ...done, live: used(live), trash: used(trash) };
	},
	/** It has changed: fetched again when it is used next. */
	forgetPackage(spec: string) {
		live.delete(spec);
		core.forgetPackage(spec);
	},
	text: (path: string) => core.text(path) ?? null,
	svg: (page: number) => core.pageSvg(page) ?? null,
	pdf: () => core.pdf(),
	complete: (path: string, pos: number, explicit: boolean) => core.complete(path, pos, explicit),
	hover: (path: string, pos: number) => core.hover(path, pos),
	signature: (path: string, pos: number) => core.signature(path, pos),
	mode: (path: string, pos: number) => core.mode(path, pos),
	outline: () => core.outline(),
	slides: () => core.slides(),
	words: (path: string, ranges: [from: number, to: number][]) => core.words(path, ranges),
	named: (path: string, pos: number) => core.named(path, pos),
	rename: (path: string, pos: number, to: string) => core.rename(path, pos, to),
	moved: (moves: [from: string, to: string][]) => core.moved(moves),
	addDictionary: (name: string, aff: string, dic: string) => core.addDictionary(name, aff, dic),
	setWords: (words: string[]) => core.setWords(words),
	misspelt: (path: string, from: number, to: number) => core.misspelt(path, from, to),
	suggest: (word: string) => core.suggest(word),
	format: (path: string, from: number, to: number) => core.format(path, from, to),
	colours: (path: string, from: number, to: number) => core.colours(path, from, to),
	colourNames: (path: string) => core.colourNames(path),
	table: (path: string, pos: number) => core.table(path, pos),
	tableEdit: (path: string, pos: number, op: TableOp) => core.tableEdit(path, pos, op),
	copiedCells: (text: string) => core.copiedCells(text),
	definition: (path: string, pos: number) => core.definition(path, pos),
	highlight: (path: string, from: number, to: number) => core.highlight(path, from, to),
	fromClick: (page: number, x: number, y: number) => core.jumpFromClick(page, x, y),
	fromCursor: (path: string, pos: number) => core.jumpFromCursor(path, pos)
};
export type Ops = typeof ops;
export type Reply = {
	id: number;
	value?: unknown;
	error?: string;
	crashed?: boolean;
	/** No answer to anything (`id` 0): a request that failed, with its status. */
	failed?: [url: string, status: number];
};

let queue: Promise<void> = Promise.resolve();
onmessage = ({ data: { id, op, args } }) => {
	queue = queue.then(async () => {
		let reply: Reply;
		try {
			await start;
		} catch (e) {
			return postMessage({ id, error: (e as Error).message, crashed: true } satisfies Reply);
		}
		try {
			reply = { id, value: (ops[op as keyof Ops] as (...a: unknown[]) => unknown)(...args) };
		} catch (e) {
			const { name, message } = e as Error;
			// The core's own errors are plain ones. Anything else (a panic, no memory, too deep a
			// recursion) leaves it unusable.
			reply = { id, error: message, crashed: name !== 'Error' };
		}
		postMessage(reply);
	});
};
