// One open document: its text, its compiler, which file is open, and jumps between the panes.
import type { EditorView } from '@codemirror/view';
import { tick, untrack } from 'svelte';
import * as Y from 'yjs';
import { toast } from 'svelte-sonner';
import { api, attempt, LIBRARY } from './api.ts';
import { withPackages } from './bundle.ts';
import { openCore, type Compiler } from './core/client.svelte.ts';
import type { Place } from './core/types.ts';
import { nearest } from './package.ts';
import { files, guessMain, type FileEntry } from './project.ts';
import type { DocInfo } from './server/docs.ts';
import type { OwnPackage, Status } from './server/own.ts';
import { firstPage } from './picture.ts';
import { holdOpen } from './signout.ts';
import { openDoc, type Sync } from './sync.ts';
import * as tabs from './tabs.ts';
import { unzip, zip, type Packed } from './zip.ts';

/** The files of a package of our own (`markus/sheet`), null if it can't be had. */
async function packageFiles(name: string, version: string, doc: string): Promise<Packed[] | null> {
	const url = `/packages/${name}-${version}.zip?doc=${doc}`;
	const r = await fetch(url, { redirect: 'manual' }).catch(() => null);
	if (!r?.ok) return null;
	// the folders above, except the first one, which `unzip` takes away
	const top = `${name}/${version}/`.replace(/^.*?\//, '');
	return unzip(new Uint8Array(await r.arrayBuffer())).map((f) => ({
		...f,
		path: f.path.slice(top.length)
	}));
}

export class Workspace {
	readonly sync: Sync;
	compiler = $state.raw<Compiler | null>(null);
	/** Null until the server has answered. */
	info = $state.raw<DocInfo | null>(null);
	files = $state.raw<FileEntry[]>([]);
	#open = $state('');
	tabs = $state.raw(tabs.none);
	/** Where the editor should go; a new object each time. */
	spot = $state.raw<{ at: number } | null>(null);
	/** Where the preview should go. */
	place = $state.raw<Place[] | null>(null);
	/** Where the cursor is; the preview only moves if that can't be seen. */
	follow = $state.raw<Place[] | null>(null);

	main = $derived.by(() => {
		const main = this.files.find((f) => f.id === this.info?.main);
		if (main) return main.id;
		const path = guessMain(this.files.map((f) => f.path));
		return this.files.find((f) => f.path === path)?.id ?? '';
	});
	file = $derived(this.files.find((f) => f.id === this.open));

	/** It has a `typst.toml`: other documents can import it. */
	isPackage = $derived(this.files.some((f) => f.path === 'typst.toml'));
	/** What the server says about it as a package. */
	pack = $state.raw<Status | null>(null);

	readOnly = $derived.by(() => this.sync.onlyReads || this.sync.status === 'refused');
	/** The editor, and the text file it had last. */
	view: EditorView | null = null;
	lastText = '';

	/** Files put in here, by hash: they can be used before the server has them. */
	readonly uploads = new Map<string, Uint8Array>();
	#undo = new Map<string, Y.UndoManager>();
	#closed = false;
	#release: () => void;
	/** The first page as it is in the picture on the server; undefined = not looked at yet. */
	#pictured: string | undefined;

	constructor(user: string, id: string) {
		this.sync = openDoc(user, id);
		this.#release = holdOpen(user);
		this.#map.observeDeep(this.#onChange);
		this.sync.onmeta = () => void this.refresh();
		void this.refresh();
	}
	/** The id of the open file. Setting it opens a tab. */
	get open() {
		return this.#open;
	}
	set open(id: string) {
		this.#open = id;
		if (id)
			this.#setTabs(
				tabs.opened(
					untrack(() => this.tabs),
					id
				)
			);
	}
	#setTabs(to: tabs.Tabs) {
		if (to === untrack(() => this.tabs)) return;
		this.tabs = to;
		tabs.save(this.sync.id, to);
	}
	/** Its tab stays when another file is opened. */
	keep = (id: string) =>
		this.#setTabs(
			tabs.kept(
				untrack(() => this.tabs),
				id
			)
		);
	shut(id: string) {
		this.#setTabs(tabs.closed(this.tabs, id));
		if (!this.tabs.list.includes(this.open)) this.open = tabs.last(this.tabs);
	}
	shutOthers = () => this.#setTabs(tabs.others(this.tabs, this.open));
	moveTab = (id: string, to: string) => this.#setTabs(tabs.moved(this.tabs, id, to));

	get #map() {
		return this.sync.doc.getMap('files');
	}

	/** To be called when there is something to show (`sync.ready`). */
	start() {
		if (this.compiler || this.#closed) return;
		this.files = files(this.sync.doc);
		const old = tabs.only(tabs.load(this.sync.id), new Set(this.files.map((f) => f.id)));
		this.tabs = old;
		this.open ||= this.main;
		if (old.list.length < 2) this.keep(this.open);
		this.compiler = openCore(this.sync.doc, () => this.main, this.blob, this.sync.id);
	}
	async refresh() {
		const r = await fetch(`/api/doc/${this.sync.id}`, { redirect: 'manual' }).catch(() => null);
		if (r?.ok) this.info = await r.json();
	}
	async loadPack() {
		this.pack = await api<Status | null>('GET', `/api/doc/${this.sync.id}/package`);
	}
	blob = async (hash: string): Promise<Uint8Array | null> => {
		const here = this.uploads.get(hash);
		if (here) return here;
		const r = await fetch(`/api/doc/${this.sync.id}/blob/${hash}`, { redirect: 'manual' });
		return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
	};

	#onChange = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
		// (written here, not by somebody else)
		for (const e of events)
			if (e.target instanceof Y.Text && e.transaction.local) this.keep(String(e.path[0]));
		if (events.every((e) => e.target instanceof Y.Text)) return;
		this.files = files(this.sync.doc);
		const left = tabs.only(this.tabs, new Set(this.files.map((f) => f.id)));
		this.#setTabs(left);
		// the open one was deleted
		if (this.open && !this.file) this.open = tabs.last(left) || this.main;
	};

	async setMeta(change: { title?: string; main?: string }) {
		this.info = await api<DocInfo>('PATCH', `/api/doc/${this.sync.id}`, change);
	}
	/** Puts text where the cursor was, in the text file that was open last. */
	async insert(make: (path: string) => string) {
		const last = this.files.find((f) => f.id === this.lastText) ?? {
			...this.files.find((f) => f.id === this.main)
		};
		if (!last.text || !last.path) return;
		this.open = last.id!;
		await tick();
		this.view?.dispatch(this.view.state.replaceSelection(make(last.path)));
		this.view?.focus();
	}

	/** All files as a ZIP, also those the server doesn't have yet, and with `packages` the own ones it
	 *  imports. `missing`: couldn't be had. */
	async zip(packages: boolean): Promise<{ bytes: Uint8Array<ArrayBuffer>; missing: string[] }> {
		const missing: string[] = [];
		const all = await Promise.all(
			files(this.sync.doc).map(async (f) => {
				const bytes = f.text
					? new TextEncoder().encode(f.text.toString())
					: await this.blob(f.blob!).catch(() => null);
				if (!bytes) missing.push(f.path);
				return bytes ? [{ path: f.path, bytes }] : [];
			})
		);
		let out: Packed[] = all.flat();
		if (packages) {
			const main = this.files.find((f) => f.id === this.main)?.path ?? 'main.typ';
			const more = await withPackages(out, main, (name, version) =>
				packageFiles(name, version, this.sync.id)
			);
			out = more.files;
			missing.push(...more.missing);
		}
		return { bytes: zip(out) as Uint8Array<ArrayBuffer>, missing };
	}

	/** The first page changed and isn't in the picture for the list of documents. */
	get pictureOld() {
		const hash = this.compiler?.pages[0]?.hash;
		if (!hash || !this.info || this.sync.role === null || this.readOnly) return false;
		if (this.#pictured === undefined) {
			const { picture, edited } = this.info;
			this.#pictured = picture && picture >= edited ? hash : '';
		}
		return hash !== this.#pictured;
	}
	async sendPicture() {
		const page = this.compiler?.pages[0];
		if (!page || !this.pictureOld) return;
		const svg = await this.compiler!.svg(0);
		const picture = svg && (await firstPage(svg, page.width, page.height));
		if (!picture) return;
		await api('PUT', `/api/doc/${this.sync.id}/picture`, picture);
		this.#pictured = page.hash;
	}

	/** The undo steps of a file: only what was typed in this tab. */
	undoOf(text: Y.Text, id: string): Y.UndoManager {
		let u = this.#undo.get(id);
		if (!u) this.#undo.set(id, (u = new Y.UndoManager(text, { trackedOrigins: new Set() })));
		return u;
	}

	/** Opens a place in a file; paths start with "/", as the compiler's do, or with a package. `word` is
	 *  what was clicked. */
	goto(path: string, at: number, word = '') {
		const own = /^@(?!preview\/)(.+?):(.+?)(\/.+)$/.exec(path);
		if (own) return void this.#gotoPackage(own[1], own[2], own[3], at, word);
		const f = this.files.find((f) => '/' + f.path === path);
		if (!f) return;
		this.open = f.id;
		if (f.text) this.spot = { at };
	}
	/** The package's document, in a new tab. */
	#gotoPackage(name: string, version: string, path: string, at: number, word: string) {
		return attempt(async () => {
			const all = await api<OwnPackage[]>('GET', '/api/packages/own');
			const mine = all.filter((p) => `${p.ns}/${p.name}` === name && p.doc);
			const doc = (mine.find((p) => p.version === version) ?? mine[0])?.doc;
			if (!doc) return void toast(`You can use “${name.split('/')[1]}”, but not open its document`);
			if (doc === this.sync.id) return this.land(path, at, word);
			const to = new URLSearchParams({ file: path, at: String(at), word });
			window.open(`/d/${doc}?${to}`, '_blank', 'noopener');
		});
	}
	/** Brings a package that this document uses back from the trash. */
	restorePackage(doc: string) {
		return attempt(async () => {
			await api('POST', `/api/doc/${doc}/restore`);
			window.dispatchEvent(new Event(LIBRARY));
			await this.compiler?.look();
		});
	}
	/** Opens a place that belongs to another version of the file: where the word is nearest to it,
	 *  best where it is defined. */
	land(path: string, at: number, word: string) {
		const text = this.files.find((f) => '/' + f.path === path)?.text?.toString() ?? '';
		this.goto(path, nearest(text, at, word));
	}
	/** Shows a place of the open file in the preview. */
	async reveal(pos: number) {
		const places = await this.#places(pos);
		if (places?.length) this.place = places;
	}
	#places = async (pos: number) =>
		this.file && this.compiler?.fromCursor('/' + this.file.path, pos);

	#wait: ReturnType<typeof setTimeout> | undefined;
	/** The cursor moved: shows its place in the preview after a pause. */
	moved() {
		clearTimeout(this.#wait);
		const wait = (this.#wait = setTimeout(async () => {
			await this.compiler?.idle();
			const head = this.view?.state.selection.main.head;
			if (wait !== this.#wait || head === undefined || !this.file?.text) return;
			const places = await this.#places(head);
			if (wait === this.#wait && places?.length) this.follow = places;
		}, 250));
	}

	async close() {
		this.#closed = true;
		clearTimeout(this.#wait);
		this.#wait = undefined;
		this.#map.unobserveDeep(this.#onChange);
		await Promise.race([
			this.sendPicture().catch(() => {}),
			new Promise((r) => setTimeout(r, 3000))
		]);
		this.compiler?.close();
		for (const u of this.#undo.values()) u.destroy();
		await this.sync.close();
		this.#release();
		window.dispatchEvent(new Event(LIBRARY));
	}
}
