// The user's documents and folders, and those of their teams.
import { page } from '$app/state';
import { api, attempt } from './api.ts';
import { disown } from './sync.ts';
import { prefs } from './prefs.svelte.ts';
import type { DocInfo } from './server/docs.ts';
import type { Folder } from './server/folders.ts';
import type { Team } from './server/teams.ts';

/** Where documents are: `mine`, `shared` (with the user, by others), or a team's id. */
export type Place = string;
export const MINE = 'mine';
export const SHARED = 'shared';
/** A folder in a place; null: its top. */
export type Spot = { place: Place; folder: string | null };

export const placeOf = (d: DocInfo): Place => (d.guest ? SHARED : (d.team ?? MINE));

export class Library {
	docs = $state.raw<DocInfo[]>([]);
	folders = $state.raw<Folder[]>([]);
	teams = $state.raw<Team[]>([]);
	loaded = $state(false);

	#asked = 0;
	#disowned = new Set<string>();
	load = () =>
		attempt(async () => {
			const n = ++this.#asked;
			const r = await api<{ docs: DocInfo[]; folders: Folder[]; teams: Team[] }>('GET', '/api/doc');
			if (n !== this.#asked) return; // a newer answer is on its way
			this.docs = r.docs;
			this.folders = r.folders;
			this.teams = r.teams;
			this.loaded = true;
			// a team's admin has the owner's role: those may have been the user's own before
			const moved = r.docs.filter((d) => d.team && d.role === 'owner' && !this.#disowned.has(d.id));
			for (const d of moved) this.#disowned.add(d.id);
			void disown(page.data.user.name, moved).catch(console.error);
		});

	/** Not in the trash. */
	here = $derived(this.docs.filter((d) => !d.deleted));
	trashOf = (place: Place) => this.docs.filter((d) => d.deleted && placeOf(d) === place);

	docsIn(place: Place, folder: string | null) {
		// (what is shared lies in folders of others)
		const all = this.here.filter(
			(d) => placeOf(d) === place && (place === SHARED || d.folder === folder)
		);
		return prefs.sort === 'title' ? all.sort((a, b) => a.title.localeCompare(b.title)) : all;
	}
	foldersIn = (place: Place, parent: string | null) =>
		this.folders.filter((f) => (f.team ?? MINE) === place && f.parent === parent);
	/** From the top down to it. */
	pathTo(folder: string | null): Folder[] {
		const f = this.folders.find((f) => f.id === folder);
		return f ? [...this.pathTo(f.parent), f] : [];
	}
	/** Documents in it and in the folders inside. */
	countIn = (folder: string): number =>
		this.here.filter((d) => !d.guest && d.folder === folder).length +
		this.folders.filter((f) => f.parent === folder).reduce((n, f) => n + this.countIn(f.id), 0);

	team = (place: Place) => this.teams.find((t) => t.id === place);
	/** May the user put documents there? */
	mayPut = (place: Place) =>
		place === MINE || ['admin', 'write'].includes(this.team(place)?.role ?? '');
	placeName = (place: Place) =>
		place === MINE
			? 'Documents'
			: place === SHARED
				? 'Shared with me'
				: (this.team(place)?.name ?? '');
	nameOf = ({ place, folder }: Spot) =>
		this.folders.find((f) => f.id === folder)?.name ?? this.placeName(place);
}
