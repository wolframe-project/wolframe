// One open document: its text, its compiler, which file is open, and jumps between the panes.
import * as Y from 'yjs';
import { openCore, type Compiler } from './core/client.svelte.ts';
import type { Place } from './core/types.ts';
import { files, guessMain, type FileEntry } from './project.ts';
import type { DocInfo } from './server/docs.ts';
import { openDoc, type Sync } from './sync.ts';

export class Workspace {
	readonly sync: Sync;
	compiler = $state.raw<Compiler | null>(null);
	/** Null until the server has answered. */
	info = $state.raw<DocInfo | null>(null);
	files = $state.raw<FileEntry[]>([]);
	/** The id of the open file. */
	open = $state('');
	/** Where the editor should go; a new object each time. */
	spot = $state.raw<{ at: number } | null>(null);
	/** Where the preview should go. */
	place = $state.raw<Place[] | null>(null);

	main = $derived.by(() => {
		const main = this.files.find((f) => f.id === this.info?.main);
		if (main) return main.id;
		const path = guessMain(this.files.map((f) => f.path));
		return this.files.find((f) => f.path === path)?.id ?? '';
	});
	file = $derived(this.files.find((f) => f.id === this.open));

	/** Files put in here, by hash: they can be used before the server has them. */
	readonly uploads = new Map<string, Uint8Array>();
	#undo = new Map<string, Y.UndoManager>();
	#closed = false;

	constructor(user: string, id: string) {
		this.sync = openDoc(user, id);
		this.#map.observeDeep(this.#onChange);
		void this.refresh();
	}
	get #map() {
		return this.sync.doc.getMap('files');
	}

	/** To be called when there is something to show (`sync.ready`). */
	start() {
		if (this.compiler || this.#closed) return;
		this.files = files(this.sync.doc);
		this.open ||= this.main;
		this.compiler = openCore(this.sync.doc, () => this.main, this.blob);
	}
	async refresh() {
		const r = await fetch(`/api/doc/${this.sync.id}`, { redirect: 'manual' }).catch(() => null);
		if (r?.ok) this.info = await r.json();
	}
	blob = async (hash: string): Promise<Uint8Array | null> => {
		const here = this.uploads.get(hash);
		if (here) return here;
		const r = await fetch(`/api/doc/${this.sync.id}/blob/${hash}`, { redirect: 'manual' });
		return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
	};

	#onChange = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
		if (events.every((e) => e.target instanceof Y.Text)) return;
		this.files = files(this.sync.doc);
		// the open one was deleted
		if (this.open && !this.file) this.open = this.main;
	};

	/** The undo steps of a file: only what was typed in this tab. */
	undoOf(text: Y.Text, id: string): Y.UndoManager {
		let u = this.#undo.get(id);
		if (!u) this.#undo.set(id, (u = new Y.UndoManager(text, { trackedOrigins: new Set() })));
		return u;
	}

	/** Opens a place in a file; paths start with "/", as the compiler's do. */
	goto(path: string, at: number) {
		const f = this.files.find((f) => '/' + f.path === path);
		if (!f) return;
		this.open = f.id;
		if (f.text) this.spot = { at };
	}
	/** Shows a place of the open file in the preview. */
	async reveal(pos: number) {
		if (!this.file) return;
		const places = await this.compiler?.fromCursor('/' + this.file.path, pos);
		if (places?.length) this.place = places;
	}

	async close() {
		this.#closed = true;
		this.#map.unobserveDeep(this.#onChange);
		this.compiler?.close();
		for (const u of this.#undo.values()) u.destroy();
		await this.sync.close();
	}
}
