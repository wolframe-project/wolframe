// The earlier versions of a document, and the one that is looked at: what the page with the history
// works on, as the document's page does on `Workspace`. Nothing is changed here.
import * as Y from 'yjs';
import { api, attempt, Failed } from './api.ts';
import { openCore, type Compiler } from './core/client.svelte.ts';
import type { Place } from './core/types.ts';
import { become } from './history.ts';
import { files, guessMain, type FileEntry } from './project.ts';
import type { DocInfo } from './server/docs.ts';
import type { Changed, Version } from './server/history.ts';
import { holdOpen } from './signout.ts';
import { openDoc, type Sync } from './sync.ts';
import { noted } from './trail.ts';

export type Shown = Omit<Changed, 'kind'> & {
	kind: Changed['kind'] | 'same';
	now?: FileEntry;
	before?: FileEntry;
};

export class Past {
	/** The document as it is now: to say what going back would change, and who has it open. */
	readonly sync: Sync;
	info = $state.raw<DocInfo | null>(null);
	/** The newest first; null until they are here. */
	versions = $state.raw<Version[] | null>(null);
	/** After this many days those without a name are gone. */
	days = $state<number | null>(null);
	/** The version that is looked at, by its last edit. Changes together with what is shown of it. */
	seq = $state(0);
	/** The one that was chosen: another one while it is loading. */
	wanted = $state(0);
	/** The id of the file that is looked at. */
	open = $state('');
	/** That version, and the one before it, once they are here. */
	#now = $state.raw<Y.Doc | null>(null);
	#before = $state.raw<Y.Doc | null>(null);
	compiler = $state.raw<Compiler | null>(null);
	/** Where the preview should go. */
	place = $state.raw<Place[] | null>(null);
	/** Where the source should go; a new object each time. */
	spot = $state.raw<{ at: number } | null>(null);

	version = $derived(this.versions?.find((v) => v.seq === this.seq));
	/** All files of the version, the changed ones first. */
	files = $derived.by((): Shown[] => {
		if (!this.#now || !this.#before) return [];
		const [now, before] = [this.#now, this.#before].map(
			(d) => new Map(files(d).map((f) => [f.id, f]))
		);
		const changed = this.version?.files ?? [];
		const with_ = (c: Omit<Shown, 'now' | 'before'>): Shown => ({
			...c,
			now: now.get(c.id),
			before: before.get(c.id)
		});
		return [
			...changed.map(with_),
			...[...now.values()]
				.filter((f) => !changed.some((c) => c.id === f.id))
				.map(({ id, path }) => with_({ id, path, kind: 'same' }))
		];
	});
	file = $derived(this.files.find((f) => f.id === this.open));
	#main = $derived.by(() => {
		const all = this.#now ? files(this.#now) : [];
		if (all.some((f) => f.id === this.info?.main)) return this.info!.main!;
		const path = guessMain(all.map((f) => f.path));
		return all.find((f) => f.path === path)?.id ?? '';
	});

	/** What the compiler has: made equal to each version, so that it only lays out what differs. */
	#shown = new Y.Doc();
	#states = new Map<number, Promise<Y.Doc>>();
	/** What `#before` is the state of. */
	#from = 0;
	#asked = 0;
	#closed = false;
	#release: () => void;

	constructor(
		user: string,
		readonly id: string
	) {
		this.sync = openDoc(user, id);
		this.#release = holdOpen(user);
	}

	/** Gets the list. Throws `Failed` with 403 for who can only read, 404 for who can't. */
	async load() {
		const url = `/api/doc/${this.id}`;
		const [info, all] = await Promise.all([
			api<DocInfo>('GET', url),
			api<{ versions: Version[]; days: number | null }>('GET', `${url}/history`)
		]);
		if (this.#closed) return;
		this.info = info;
		this.versions = all.versions;
		this.days = all.days;
	}
	async name(seq: number, name: string | null) {
		const url = `/api/doc/${this.id}/history/${seq}/name`;
		await attempt(async () => {
			await (name ? api('PUT', url, { name }) : api('DELETE', url));
			await this.load();
			if (!this.versions || !this.seq) return;
			// a name that is gone can join two versions, a new one makes two of one
			const now = this.versions.findLast((v) => v.seq >= this.seq) ?? this.versions[0];
			if (now && (now.seq !== this.seq || this.before(now.seq) !== this.#from))
				await this.look(now.seq, this.open);
		});
	}

	/** The document after this edit. */
	state(seq: number): Promise<Y.Doc> {
		let s = this.#states.get(seq);
		if (!s) {
			s = this.#fetch(seq);
			this.#states.set(seq, s);
			s.catch(() => this.#states.delete(seq));
			// a few, for going back and forth
			if (this.#states.size > 8) this.#states.delete(this.#states.keys().next().value!);
		}
		return s;
	}
	async #fetch(seq: number) {
		const doc = new Y.Doc();
		if (!seq) return doc;
		const url = `/api/doc/${this.id}/history/${seq}`;
		const r = noted(await fetch(url, { redirect: 'manual' }).catch(() => null), url);
		if (!r) throw new Failed('The server cannot be reached', 0);
		if (r.type === 'opaqueredirect' || r.status === 401)
			throw new Failed('You are signed out', 401);
		if (!r.ok) throw new Failed('This version can’t be loaded', r.status);
		Y.applyUpdate(doc, new Uint8Array(await r.arrayBuffer()));
		return doc;
	}
	/** The edit that the version began after. */
	before = (seq: number) =>
		this.versions?.[this.versions.findIndex((v) => v.seq === seq) + 1]?.seq ?? 0;

	async look(seq: number, file?: string) {
		const n = ++this.#asked;
		this.wanted = seq;
		await attempt(async () => {
			const from = this.before(seq);
			const [now, before] = await Promise.all([this.state(seq), this.state(from)]).catch((e) => {
				// what is shown stays, and is what is chosen
				if (n === this.#asked) this.wanted = this.seq;
				throw e;
			});
			if (n !== this.#asked || this.#closed) return;
			this.seq = seq;
			this.#from = from;
			this.#now = now;
			this.#before = before;
			become(this.#shown, now);
			this.compiler ??= openCore(this.#shown, () => this.#main, this.blob, this.id);
			this.open =
				(
					this.files.find((f) => f.id === (file ?? this.open)) ??
					this.files.find((f) => f.kind !== 'same' && f.id === this.#main) ??
					this.files.find((f) => f.kind !== 'same' && f.now?.text) ??
					this.files[0]
				)?.id ?? '';
		});
	}

	blob = async (hash: string): Promise<Uint8Array | null> => {
		const url = `/api/doc/${this.id}/blob/${hash}`;
		const r = noted(await fetch(url, { redirect: 'manual' }), url);
		return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
	};
	/** Opens a place in a file; paths start with "/". Those in packages can't be opened from here. */
	goto = (path: string, at: number) => {
		const f = this.files.find((f) => f.now && '/' + f.now.path === path);
		if (!f) return;
		this.open = f.id;
		if (f.now!.text) this.spot = { at };
	};
	/** Shows a place of a file in the preview, once there are pages. */
	async reveal(path: string, pos: number) {
		const n = this.#asked;
		await this.compiler?.idle();
		const places = await this.compiler?.fromCursor('/' + path, pos);
		if (places?.length && n === this.#asked) this.place = places;
	}

	async close() {
		this.#closed = true;
		this.compiler?.close();
		await this.sync.close();
		this.#release();
	}
}
