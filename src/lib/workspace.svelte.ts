// One open document: its text, its compiler, which file is open, and jumps between the panes.
import type { EditorView } from '@codemirror/view';
import { tick, untrack } from 'svelte';
import * as Y from 'yjs';
import { toast } from 'svelte-sonner';
import { write, type Found } from './across.ts';
import { api, attempt, count, LIBRARY } from './api.ts';
import { withPackages } from './bundle.ts';
import { openCore, type Compiler } from './core/client.svelte.ts';
import type { Place } from './core/types.ts';
import type { Edit } from './edits.ts';
import { placeOf, spotAt, type Spot } from './editor/spot.ts';
import { nearest } from './package.ts';
import { files, guessMain, rename, type FileEntry } from './project.ts';
import type { DocInfo } from './server/docs.ts';
import type { OwnPackage, Status } from './server/own.ts';
import { firstPage } from './picture.ts';
import { holdOpen } from './signout.ts';
import { openDoc, type Sync } from './sync.ts';
import { Steps, type Ground } from './steps.ts';
import { TableEditing, WHY } from './table.svelte.ts';
import * as tabs from './tabs.ts';
import { noted } from './trail.ts';
import { nameOf } from './tree.ts';
import { unzip, zip, type Packed } from './zip.ts';

/** The files of a package of our own (`markus/sheet`), null if it can't be had. */
async function packageFiles(name: string, version: string, doc: string): Promise<Packed[] | null> {
	const url = `/packages/${name}-${version}.zip?doc=${doc}`;
	const r = noted(await fetch(url, { redirect: 'manual' }).catch(() => null), url);
	if (!r?.ok) return null;
	// the folders above, except the first one, which `unzip` takes away
	const top = `${name}/${version}/`.replace(/^.*?\//, '');
	return unzip(new Uint8Array(await r.arrayBuffer())).map((f) => ({
		...f,
		path: f.path.slice(top.length)
	}));
}

export type Citing = {
	/** The file, null = only add it to the sources. */
	id: string | null;
	/** What it replaces: the `@` typed. */
	spot: Spot | null;
	typed: string;
};
/** Its message. */
const STEP = 'step';

export class Workspace {
	readonly sync: Sync;
	compiler = $state.raw<Compiler | null>(null);
	/** Null until the server has answered. */
	info = $state.raw<DocInfo | null>(null);
	files = $state.raw<FileEntry[]>([]);
	#open = $state('');
	tabs = $state.raw(tabs.none);
	/** Where the editor should go, up to `to` selected; a new object each time. */
	spot = $state.raw<{ at: number; to?: number } | null>(null);
	/** What is selected in the editor. */
	selection = $state.raw<{ id: string; ranges: [from: number, to: number][] } | null>(null);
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

	/** Finding in all files: open or not, what for, and what was found. */
	finding = $state(false);
	/** Grows whenever somebody calls it up. */
	called = $state(0);
	query = $state({ find: '', by: '', exact: false, regexp: false });
	found = $state.raw<Found[]>([]);
	/** Asks for a source, to be cited at this place. */
	citing = $state.raw<Citing | null>(null);

	/** The table that is open in its window. */
	table = $state.raw<TableEditing | null>(null);
	/** A new one is to be put there; the place of the cursor on the screen. */
	inserting = $state.raw<{ spot: Spot; x: number; y: number } | null>(null);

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
	readonly #steps: Steps;
	#closed = false;
	#release: () => void;
	/** The first page as it is in the picture on the server; undefined = not looked at yet. */
	#pictured: string | undefined;

	constructor(user: string, id: string) {
		this.sync = openDoc(user, id);
		this.#steps = new Steps(this.sync.doc, this.#undo);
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
		const url = `/api/doc/${this.sync.id}/blob/${hash}`;
		const r = noted(await fetch(url, { redirect: 'manual' }), url);
		return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
	};

	/** Changes more than the open file, as one step: Ctrl/Cmd+Z takes all of it back, as does the
	 *  "Undo" beside what it `says`. */
	step(run: () => void, says = '', ground?: Ground) {
		this.#steps.add(run, says, ground);
		// one message only: an older step can't be taken back before this one
		if (!says) return void toast.dismiss(STEP);
		toast(says, {
			id: STEP,
			duration: 30_000,
			action: { label: 'Undo', onClick: () => this.#back() }
		});
	}
	#back() {
		if (this.readOnly) return void toast('You can only read this document now');
		return this.#steps.back();
	}
	/** Takes back the last step, if nothing was typed in the open file since. */
	stepBack(): boolean {
		if (this.readOnly || !this.#steps.next(this.open)) return false;
		const says = this.#back();
		if (says) toast(`Taken back: ${says}`, { id: STEP, duration: 4000, action: undefined });
		return true;
	}

	/** Changes the open file, as one step of its own. */
	change(changes: Edit[], what: string) {
		const { file, view } = this;
		if (!file?.text || !view || this.readOnly) return;
		const undo = this.undoOf(file.text, file.id);
		undo.stopCapturing();
		view.dispatch({ changes, userEvent: `input.${what}` });
		undo.stopCapturing();
	}

	/** Opens the table around a place (the cursor) in its window. */
	async editTable(pos?: number) {
		const { file, view, compiler } = this;
		if (!file?.text || !view || !compiler || this.readOnly || !file.path.endsWith('.typ')) return;
		const spot = spotAt(file.text, pos ?? view.state.selection.main.head);
		const at = () => placeOf(this.sync.doc, spot).from;
		const found = await compiler.steady(() => compiler.table('/' + file.path, at()));
		if (this.file?.text !== file.text || this.readOnly) return;
		if (!found) return void toast('There is no table at the cursor', { id: 'table' });
		if ('no' in found) return void toast(WHY[found.no], { id: 'table' });
		this.closeTable();
		this.table = new TableEditing(this, compiler, file, found.table, at());
	}
	closeTable() {
		this.table?.close();
		this.table = null;
	}
	/** Asks how large a new table should be, at the cursor. */
	insertTable() {
		const { file, view } = this;
		if (!file?.text || !view || this.readOnly || !file.path.endsWith('.typ')) return;
		const { head } = view.state.selection.main;
		view.dispatch({ selection: { anchor: head }, scrollIntoView: true });
		const box = view.coordsAtPos(head) ?? view.dom.getBoundingClientRect();
		this.inserting = { spot: spotAt(file.text, head), x: box.left, y: box.bottom };
	}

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

	/** Finds in all files, first what is selected. */
	findAll() {
		const { view } = this;
		if (view?.hasFocus) {
			const { from, to } = view.state.selection.main;
			const chosen = view.state.sliceDoc(from, to);
			if (chosen.trim() && !chosen.includes('\n'))
				Object.assign(this.query, { find: chosen, regexp: false });
		}
		this.finding = true;
		this.called++;
	}
	/** Asks for a source, to be cited where the cursor is. */
	cite(from?: number, to?: number, typed = '') {
		const { file, view } = this;
		if (this.readOnly) return;
		if (!file?.text || !file.path.endsWith('.typ') || !view)
			return void (this.citing = { id: null, spot: null, typed });
		const main = view.state.selection.main;
		this.citing = {
			id: file.id,
			spot: spotAt(file.text, from ?? main.head, to ?? main.head),
			typed
		};
	}

	/** Gives files other paths, and changes the paths to them in the text. False: they aren't what
	 *  they were any more. */
	async move(moves: { id: string; from: string; to: string }[]): Promise<boolean> {
		const answer = await this.compiler?.steady(() =>
			this.compiler!.moved(moves.map(({ from, to }) => ['/' + from, '/' + to]))
		);
		const changes = answer ?? [];
		const now = files(this.sync.doc);
		const same = moves.every(({ id, from }) => now.find((f) => f.id === id)?.path === from);
		const going = new Set(moves.map((m) => m.id));
		const taken = now.some(
			(f) => !going.has(f.id) && moves.some((m) => `${f.path}/`.startsWith(`${m.to}/`))
		);
		if (this.readOnly || !same || taken) {
			toast('Somebody changed the files meanwhile. Try again');
			return false;
		}
		const run = () => {
			write(this.sync.doc, changes);
			for (const { id, to } of moves) rename(this.sync.doc, id, to);
		};
		const n = changes.length;
		// (a file that moves can also have paths to others in it)
		const only = moves.length === 1 && !changes.some((c) => c.path === '/' + moves[0].from);
		const what = only ? ` to ${nameOf(moves[0].to)}` : '';
		// (it may be the name that has to change for the compiler to go on)
		const says = answer ? '' : 'The compiler doesn’t answer: paths in the text stay as they are';
		this.step(run, n ? `${count(n, 'path')}${what} changed too` : says);
		return true;
	}

	/** All files as a ZIP, also those the server doesn't have yet, and with `packages` the own ones it
	 *  imports. `missing`: couldn't be had. */
	async zip(
		packages: boolean
	): Promise<{ bytes: Uint8Array<ArrayBuffer>; missing: string[]; packages: string[] }> {
		const missing: string[] = [];
		let along: string[] = [];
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
			along = more.packages;
			missing.push(...more.missing);
		}
		return { bytes: zip(out) as Uint8Array<ArrayBuffer>, missing, packages: along };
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
	goto(path: string, at: number, word = '', to?: number) {
		const own = /^@(?!preview\/)(.+?):(.+?)(\/.+)$/.exec(path);
		if (own) return void this.#gotoPackage(own[1], own[2], own[3], at, word);
		const f = this.files.find((f) => '/' + f.path === path);
		if (!f) return;
		this.open = f.id;
		if (f.text) this.spot = { at, to };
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
		this.closeTable();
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
