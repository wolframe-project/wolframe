// A document's compiler: keeps the core in the worker equal to the `Y.Doc` and compiles whenever
// something changed. Changes go to the worker at once, but only one compile is asked for at a time,
// so typing never queues them up.
import { untrack } from 'svelte';
import * as Y from 'yjs';
import { files, words, type FileEntry } from '../project.ts';
import { note, noted, noteRequest } from '../trail.ts';
import { shortDay } from '../when.ts';
import type {
	Change,
	Colour,
	Compiled,
	Completion,
	Diagnostic,
	Edited,
	Formatted,
	Highlight,
	Hover,
	Jump,
	Looked,
	Mode,
	Named,
	Outline,
	PageInfo,
	Place,
	Renamed,
	Signature,
	Slides,
	TableOp,
	Target
} from './types.ts';
import type { Ops, Reply } from './worker.ts';

const FONT = /\.(ttf|otf|ttc|otc)$/i;
const CRASHES = 3;
const MINUTE = 60_000;
/** How often to ask whether a package that isn't released has changed. */
const ASK = 3000;

type Known = { path: string; text?: Y.Text; blob?: string };

/** What the server calls the package's state now: null = not there, undefined = no answer. A
 *  release has none, which is a change as well: it is fetched once more, and then kept. */
async function stateOf(spec: string, id: string): Promise<string | null | undefined> {
	const [, name, version] = /^@(.+):(.+)$/.exec(spec)!;
	const r = await fetch(`/packages/${name}-${version}.tar.gz?doc=${id}`, {
		method: 'HEAD',
		redirect: 'manual'
	}).catch(() => null);
	if (r?.ok) return r.headers.get('x-working-copy') ?? 'released';
	return r?.status === 404 ? null : undefined;
}

export class Compiler {
	/** Of the last text that compiled. */
	pages = $state.raw<PageInfo[]>([]);
	/** Of the last text that was compiled without having changed meanwhile. */
	problems = $state.raw<Diagnostic[]>([]);
	/** Packages in them that aren't released, as they are now: "@markus/sheet:1.0.0". */
	unreleased = $state.raw<string[]>([]);
	/** These pages are slides. */
	presentable = $state(false);
	/** The pages don't show the last edits yet. */
	busy = $state(true);
	/** Changes when words may have become right or wrong without being touched. */
	spelled = $state(0);
	/** Why there is no compiler, after it crashed too often. */
	failure = $state<string | null>(null);

	#worker: Worker | null = null;
	#asked = new Map<number, (r: Reply) => void>();
	#id = 0;
	#version = 0;
	/** The one `problems` belong to. */
	#checked = -1;
	#compiling = false;
	/** This worker has compiled at least once. */
	#compiled = false;
	#crashes: number[] = [];
	/** What the worker has, by file id. */
	#known = new Map<string, Known>();
	#fonts = new Set<string>();
	#main = '';
	#loading = new Map<string, Promise<void>>();
	#loaded = new Map<string, Uint8Array>();
	#retry: ReturnType<typeof setTimeout> | undefined;
	/** See `Compiled.live`. */
	#live: Compiled['live'] = {};
	#look: ReturnType<typeof setTimeout> | undefined;
	#looking = false;
	#waiting: (() => void)[] = [];
	#spelling = false;
	/** Those the last text needs. */
	#needed: string[] = [];
	#dictionaries = new Map<string, Promise<[aff: string, dic: string] | null>>();
	/** Those this worker has. */
	#given = new Set<string>();
	#closed = false;
	#stopWatching: () => void;

	constructor(
		readonly doc: Y.Doc,
		readonly main: () => string,
		readonly blob: (hash: string) => Promise<Uint8Array | null>,
		/** The document's id on the server: what it may import depends on it. */
		readonly id = ''
	) {
		this.#start();
		this.#map.observeDeep(this.#onChange);
		doc.getMap('words').observe(this.#onWords);
		document.addEventListener('visibilitychange', this.#onVisible);
		this.#stopWatching = $effect.root(() => {
			$effect(() => {
				main();
				untrack(() => this.#changed());
			});
		});
	}
	get #map() {
		return this.doc.getMap('files');
	}

	// ---- the worker ----

	#start() {
		this.#stop();
		this.failure = null;
		this.#known.clear();
		this.#fonts.clear();
		this.#given.clear();
		this.#main = '';
		this.#compiling = this.#compiled = false;
		this.#live = {};
		const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
		this.#worker = w;
		w.addEventListener('message', ({ data }: MessageEvent<Reply>) => {
			if (w !== this.#worker) return;
			if (data.failed) return noteRequest('GET', ...data.failed);
			if (data.crashed) return this.#crash(data.error!);
			const done = this.#asked.get(data.id);
			this.#asked.delete(data.id);
			done?.(data);
		});
		w.addEventListener('error', (e) => {
			if (w === this.#worker) this.#crash(e.message || 'The compiler could not be loaded.');
		});
		if (this.id) this.#post('importFor', [this.id]);
		this.#onWords();
		this.#changed();
	}
	#stop() {
		this.#worker?.terminate();
		this.#worker = null;
		const asked = [...this.#asked.values()];
		this.#asked.clear();
		for (const done of asked) done({ id: 0, error: 'stopped' });
	}
	#crash(reason: string) {
		console.error('The compiler crashed:', reason);
		note(`The compiler crashed: ${reason}`);
		const now = Date.now();
		this.#crashes = [...this.#crashes.filter((t) => t > now - MINUTE), now];
		if (this.#crashes.length <= CRASHES) return this.#start();
		this.#stop();
		this.failure = reason;
		this.busy = false;
		this.#rest();
	}
	restart() {
		this.#crashes = [];
		this.#start();
	}

	#post<K extends keyof Ops>(op: K, args: Parameters<Ops[K]>, done?: (r: Reply) => void) {
		if (!this.#worker) return void done?.({ id: 0, error: 'stopped' });
		const id = ++this.#id;
		if (done) this.#asked.set(id, done);
		this.#worker.postMessage({ id, op, args });
	}
	/** The answer, or null if there is none or the text has changed since. */
	#ask<T>(op: keyof Ops, ...args: unknown[]): Promise<T | null> {
		const version = this.#version;
		return new Promise((ok) =>
			this.#post(op, args as never, (r) =>
				ok(r.error !== undefined || version !== this.#version ? null : ((r.value as T) ?? null))
			)
		);
	}

	/** Grows with every change: an answer belongs to the text of its version. */
	get version() {
		return this.#version;
	}
	/** `problems` are those of the text as it is now. */
	get fresh() {
		return this.#checked === this.#version;
	}

	/** Asks again if the text has changed before the answer: null then only means that there is none. */
	async steady<T>(ask: () => Promise<T | null>): Promise<T | null> {
		for (let i = 0; ; i++) {
			const version = this.#version;
			const r = await ask();
			if (r !== null || version === this.#version || i === 50) return r;
		}
	}

	// ---- the document ----

	#onChange = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
		for (const e of events) {
			const file = this.#known.get(String(e.path[0]));
			// (a text that isn't known yet is sent as a whole)
			if (e.target instanceof Y.Text && file?.text === e.target) this.#edits(file, e);
		}
		this.#changed();
	};
	#edits(file: Known, e: Y.YEvent<Y.AbstractType<unknown>>) {
		// What is deleted and inserted at the same place goes over as one edit. With a closing bracket
		// gone for a moment, Typst reads the whole file anew, and lays out all of it again.
		let [pos, gone, text] = [0, 0, ''];
		const flush = () => {
			if (gone || text) this.#edit(file, pos, pos + gone, text);
			pos += text.length;
			[gone, text] = [0, ''];
		};
		for (const d of e.delta as { retain?: number; insert?: unknown; delete?: number }[]) {
			if (d.retain) {
				flush();
				pos += d.retain;
			} else if (d.delete) gone += d.delete;
			else if (typeof d.insert === 'string') text += d.insert;
			else return this.#whole(file);
		}
		flush();
	}
	#edit(file: Known, from: number, to: number, text: string) {
		this.#post('edit', ['/' + file.path, from, to, text], (r) => {
			// Half an emoji was cut off: Yjs replaces the rest, the core refuses.
			if (r.error !== undefined && this.#worker && [...this.#known.values()].includes(file)) {
				this.#whole(file);
				this.#compile();
			}
		});
	}
	#whole(file: Known) {
		this.#post('setFile', ['/' + file.path, new TextEncoder().encode(file.text!.toString())]);
	}

	#changed() {
		if (this.#closed) return;
		this.#version++;
		this.busy = true;
		if (!this.#worker) {
			// the edit may have removed what it crashed on
			if (this.#crashes.length && this.#crashes[0] < Date.now() - MINUTE) this.#start();
			else this.busy = false;
			return;
		}
		this.#files();
		this.#compile();
	}
	/** Tells the worker about files added, removed, renamed or replaced. */
	#files() {
		const now = new Map(files(this.doc).map((f) => [f.id, f]));
		const same = (a: Known, b: FileEntry | undefined) =>
			b && a.path === b.path && a.text === b.text && a.blob === b.blob;

		const fonts = new Set(
			[...now.values()].flatMap((f) => (f.blob && FONT.test(f.path) ? f.blob : []))
		);
		// the core can't forget one
		if ([...this.#fonts].some((h) => !fonts.has(h))) return this.#start();

		for (const [id, f] of this.#known)
			if (!same(f, now.get(id))) {
				this.#post('removeFile', ['/' + f.path]);
				this.#known.delete(id);
			}
		const wanted = new Set<string>();
		for (const [id, { path, text, blob }] of now) {
			if (this.#known.has(id)) continue;
			if (text) this.#whole({ path, text });
			else {
				const bytes = this.#loaded.get(blob!);
				if (!bytes) {
					wanted.add(blob!);
					continue;
				}
				if (fonts.has(blob!) && !this.#fonts.has(blob!)) {
					this.#fonts.add(blob!);
					this.#post('addFont', [bytes]);
				}
				this.#post('setFile', ['/' + path, bytes]);
			}
			this.#known.set(id, { path, text, blob });
		}
		this.#loaded.clear();
		for (const h of wanted) this.#load(h);

		const main = '/' + (now.get(this.main())?.path ?? 'main.typ');
		if (main !== this.#main) this.#post('setMain', [(this.#main = main)]);
	}
	#load(hash: string) {
		if (this.#loading.has(hash)) return;
		const load = async () => {
			const bytes = await this.blob(hash).catch(() => null);
			this.#loading.delete(hash);
			if (this.#closed) return;
			if (bytes) this.#loaded.set(hash, bytes);
			else {
				clearTimeout(this.#retry);
				this.#retry = setTimeout(() => this.#changed(), 10_000);
			}
			// all together, or every picture of a new document would mean another compile
			if (!this.#loading.size) this.#arrived();
		};
		this.#loading.set(hash, load());
	}
	#arrived() {
		if (this.#loaded.size) this.#changed();
		else this.#compile();
	}

	#compile() {
		if (this.#compiling || !this.#worker) return;
		// the first one waits for the pictures, or they would all be reported as missing
		if (this.#loading.size && !this.#compiled) return;
		this.#compiling = true;
		const worker = this.#worker;
		// after the questions that the same edit leads to (colours): they need no compile
		queueMicrotask(() => worker === this.#worker && this.#compileNow());
	}
	#compileNow() {
		const version = this.#version;
		this.#post('compile', [], (r) => {
			this.#compiling = false;
			if (!this.#worker || this.#closed) return;
			this.#compiled = true;
			if (r.error === undefined) {
				const { ok, pages, diagnostics, live, trash, dictionaries, slides } = r.value as Compiled;
				this.#live = live;
				this.unreleased = Object.keys(live).filter((spec) => live[spec] !== null);
				this.#lookLater();
				if (ok) [this.pages, this.presentable] = [pages, slides];
				if (String(dictionaries) !== String(this.#needed)) {
					this.#needed = dictionaries;
					this.spelled++;
				}
				this.#learn();
				// (their places are those of an older text otherwise)
				if (version === this.#version) {
					this.#checked = version;
					this.problems = [...diagnostics, ...this.#trashed(trash)];
				}
			}
			if (version !== this.#version) return this.#compile();
			if (this.#loading.size) return;
			this.busy = false;
			this.#rest();
		});
	}

	// ---- packages that can change ----

	/** The warnings about packages in the trash, where they are imported. */
	#trashed(trash: Compiled['trash']): Diagnostic[] {
		return Object.entries(trash).map(([spec, { until, doc }]) => {
			let [path, from]: [string | null, number] = [null, 0];
			for (const f of files(this.doc)) {
				const at = f.path.endsWith('.typ') ? f.text!.toString().indexOf(`"${spec}"`) : -1;
				if (at < 0) continue;
				[path, from] = ['/' + f.path, at];
				break;
			}
			return {
				severity: 'warning',
				message: `${spec} is in the trash`,
				hints: [`It still works here, until it is gone for good on ${shortDay(until)}.`],
				path,
				from,
				to: path ? from + spec.length + 2 : 0,
				fixes: [],
				...(doc && { restore: doc })
			};
		});
	}
	/** Asks at once whether one has changed. */
	look = () => this.#lookNow();

	#onVisible = () => {
		if (!document.hidden) void this.#lookNow();
	};
	/** Only while there are any and somebody can see it. */
	#lookLater() {
		clearTimeout(this.#look);
		if (this.#closed || document.hidden || !Object.keys(this.#live).length) return;
		this.#look = setTimeout(() => this.#lookNow(), ASK);
	}
	async #lookNow() {
		if (this.#looking || this.#closed) return;
		this.#looking = true;
		const known = this.#live;
		const now = await Promise.all(
			Object.keys(known).map(async (spec) => [spec, await stateOf(spec, this.id)] as const)
		);
		this.#looking = false;
		if (this.#closed) return;
		// (compiled meanwhile: these may be old answers, the next ones aren't)
		const changed = now.filter(
			([spec, state]) =>
				state !== undefined &&
				spec in this.#live &&
				this.#live[spec] === known[spec] &&
				state !== known[spec]
		);
		for (const [spec] of changed) this.#post('forgetPackage', [spec]);
		if (changed.length) this.#changed();
		this.#lookLater();
	}

	// ---- spelling ----

	/** The dictionaries are only fetched once somebody wants this. */
	set spelling(on: boolean) {
		this.#spelling = on;
		this.#learn();
	}
	#onWords = () => {
		this.#post('setWords', [words(this.doc)]);
		this.spelled++;
	};
	/** Gives the worker the dictionaries it needs, after its first compile. */
	#learn() {
		if (!this.#spelling || !this.#compiled) return;
		for (const name of this.#needed) {
			if (this.#given.has(name)) continue;
			this.#given.add(name);
			const worker = this.#worker;
			void this.#dictionary(name).then((files) => {
				if (worker !== this.#worker || this.#closed) return;
				if (!files) return void this.#given.delete(name); // again after the next compile
				this.#post('addDictionary', [name, ...files], () => this.spelled++);
			});
		}
	}
	#dictionary(name: string) {
		let p = this.#dictionaries.get(name);
		if (!p) {
			const get = async (kind: string) => {
				const url = `/dictionaries/${name}.${kind}`;
				const r = noted(await fetch(url, { redirect: 'manual' }), url);
				if (!r.ok) throw new Error(`The dictionary ${name} could not be loaded.`);
				return r.text();
			};
			p = Promise.all([get('aff'), get('dic')]).catch(async (e) => {
				console.warn((e as Error).message);
				await new Promise((r) => setTimeout(r, 30_000)); // (not after every letter)
				this.#dictionaries.delete(name);
				return null;
			});
			this.#dictionaries.set(name, p);
		}
		return p;
	}
	/** The words between two places that aren't right. */
	misspelt = (path: string, from: number, to: number) =>
		this.#ask<[from: number, to: number][]>('misspelt', path, from, to);
	/** What it could have been; can take half a second. */
	suggest = (word: string) => this.#ask<string[]>('suggest', word);

	// ---- questions ----

	/** Resolves when everything up to now is compiled, or can't be. */
	idle(): Promise<void> {
		return this.busy ? new Promise((ok) => this.#waiting.push(ok)) : Promise.resolve();
	}
	#rest() {
		for (const ok of this.#waiting.splice(0)) ok();
	}

	/** The page as it was last compiled. Null while a new worker has none yet. */
	svg(page: number): Promise<string | null> {
		return new Promise((ok) =>
			this.#post('svg', [page], (r) => ok((r.value as string | undefined) ?? null))
		);
	}
	/** Of the last text that compiled. */
	async pdf(): Promise<Uint8Array<ArrayBuffer>> {
		await this.idle();
		return new Promise((ok, no) =>
			this.#post('pdf', [], (r) =>
				r.error === undefined ? ok(r.value as Uint8Array<ArrayBuffer>) : no(new Error(r.error))
			)
		);
	}
	text = (path: string) => this.#ask<string>('text', path);
	complete = (path: string, pos: number, explicit: boolean) =>
		this.#ask<[from: number, Completion[]]>('complete', path, pos, explicit);
	hover = (path: string, pos: number) => this.#ask<Hover>('hover', path, pos);
	signature = (path: string, pos: number) => this.#ask<Signature>('signature', path, pos);
	mode = (path: string, pos: number) => this.#ask<Mode>('mode', path, pos);
	outline = () => this.#ask<Outline>('outline');
	/** Which pages are one slide, and its notes. Null before anything has compiled. */
	slides = () => this.#ask<Slides>('slides');
	/** How many are selected. */
	words = (path: string, ranges: [from: number, to: number][]) =>
		this.#ask<number>('words', path, ranges);
	named = (path: string, pos: number) => this.#ask<Named>('named', path, pos);
	rename = (path: string, pos: number, to: string) => this.#ask<Renamed>('rename', path, pos, to);
	/** What to change in the text when files get other paths; to be asked before they do. */
	moved = (moves: [from: string, to: string][]) => this.#ask<Change[]>('moved', moves);
	/** Tidied: the whole file, or with a selection the smallest whole piece around it. */
	format = (path: string, from: number, to: number) =>
		this.#ask<Formatted>('format', path, from, to);
	colours = (path: string, from: number, to: number) =>
		this.#ask<Colour[]>('colours', path, from, to);
	/** The names of colours that mean Typst's in this file. */
	colourNames = (path: string) => this.#ask<string[]>('colourNames', path);
	/** The innermost table around a place. */
	table = (path: string, pos: number) => this.#ask<Looked>('table', path, pos);
	tableEdit = (path: string, pos: number, op: TableOp) =>
		this.#ask<Edited>('tableEdit', path, pos, op);
	/** The cells in copied Typst. */
	copiedCells = (text: string) => this.#ask<string[][]>('copiedCells', text);
	definition = (path: string, pos: number) => this.#ask<Target>('definition', path, pos);
	highlight = (path: string, from: number, to: number) =>
		this.#ask<Highlight[]>('highlight', path, from, to);
	fromClick = (page: number, x: number, y: number) => this.#ask<Jump>('fromClick', page, x, y);
	fromCursor = (path: string, pos: number) => this.#ask<Place[]>('fromCursor', path, pos);

	close() {
		this.#closed = true;
		this.#stopWatching();
		this.#map.unobserveDeep(this.#onChange);
		this.doc.getMap('words').unobserve(this.#onWords);
		document.removeEventListener('visibilitychange', this.#onVisible);
		clearTimeout(this.#look);
		clearTimeout(this.#retry);
		this.#stop();
		this.#rest();
	}
}

/** `main` is the id of the file to compile, `blob` gets a file's bytes by its hash. */
export const openCore = (
	doc: Y.Doc,
	main: () => string,
	blob: (hash: string) => Promise<Uint8Array | null>,
	id?: string
) => new Compiler(doc, main, blob, id);
