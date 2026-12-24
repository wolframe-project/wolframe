// The user's documents and folders.
import { api, attempt } from './api.ts';
import { prefs } from './prefs.svelte.ts';
import type { DocInfo } from './server/docs.ts';
import type { Folder } from './server/folders.ts';

export class Library {
	docs = $state.raw<DocInfo[]>([]);
	folders = $state.raw<Folder[]>([]);
	loaded = $state(false);

	load = () =>
		attempt(async () => {
			const r = await api<{ docs: DocInfo[]; folders: Folder[] }>('GET', '/api/doc');
			this.docs = r.docs;
			this.folders = r.folders;
			this.loaded = true;
		});

	/** Not in the trash. */
	here = $derived(this.docs.filter((d) => !d.deleted));
	trash = $derived(this.docs.filter((d) => d.deleted));

	docsIn(folder: string | null) {
		const all = this.here.filter((d) => d.folder === folder);
		return prefs.sort === 'title' ? all.sort((a, b) => a.title.localeCompare(b.title)) : all;
	}
	foldersIn = (folder: string | null) => this.folders.filter((f) => f.parent === folder);
	/** From the top down to it. */
	pathTo(folder: string | null): Folder[] {
		const f = this.folders.find((f) => f.id === folder);
		return f ? [...this.pathTo(f.parent), f] : [];
	}
	/** Documents in it and in the folders inside. */
	countIn = (folder: string): number =>
		this.here.filter((d) => d.folder === folder).length +
		this.foldersIn(folder).reduce((n, f) => n + this.countIn(f.id), 0);
	nameOf = (folder: string | null) =>
		this.folders.find((f) => f.id === folder)?.name ?? 'Documents';
}
