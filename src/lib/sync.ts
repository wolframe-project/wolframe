// Keeps a document's `Y.Doc` equal on the server, in this browser and in memory. Every edit is kept
// in IndexedDB until the server has confirmed it, so nothing typed is lost: not offline, not after
// the Authelia session ended, not when the tab is closed.
import { createSubscriber } from 'svelte/reactivity';
import { clearDocument, IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';
import { Here } from './here.ts';
import type { Tab } from './server/here.ts';
import { noted, noteRequest } from './trail.ts';

export type Status = 'saved' | 'saving' | 'offline' | 'signin' | 'refused';
type Net = {
	fetch: (url: string, init?: RequestInit) => Promise<Response>;
	EventSource: typeof EventSource;
	/** Scales every delay (tests). */
	tempo: number;
};

const WAIT = 300;
const WAIT_AT_MOST = 2000;
/** The same while others have the document open. */
const WAIT_TOGETHER = 80;
const WAIT_TOGETHER_AT_MOST = 250;
const CURSOR = 80;
const RETRY_AT_MOST = 30_000;
/** A stream that ends sooner than this counts as failed. */
const STREAM_LIVES = 5000;
/** Longer state vectors aren't sent in the address (nginx takes 8 KB): the answer is then the whole
 *  document. They grow with every session that edited it. */
const LONGEST_SV = 1500;

class Trouble extends Error {
	constructor(
		readonly status: 'offline' | 'signin' | 'refused',
		/** It was an edit that was refused. */
		readonly edit = false
	) {
		super(status);
	}
}

// ---- the copies in IndexedDB: one database per user and document ----

const prefix = (user: string) => `wolframe:${encodeURIComponent(user)}:`;
const DIRTY = 'dirty:'; // + the tab that has unsent edits

const result = <T>(r: IDBRequest<T>) =>
	new Promise<T>((ok, no) => {
		r.onsuccess = () => ok(r.result);
		r.onerror = () => no(r.error);
	});

const databases = async () => (await indexedDB.databases()).flatMap((d) => d.name ?? []);

/** The marks of tabs with edits the server hasn't confirmed, each with the tab's edit count. */
async function dirtyMarks(name: string): Promise<[string, number][]> {
	if (!(await databases()).includes(name)) return []; // opening it would create it
	const db = await result(indexedDB.open(name));
	try {
		if (!db.objectStoreNames.contains('custom')) return [];
		const store = db.transaction('custom').objectStore('custom');
		const [keys, counts] = await Promise.all([result(store.getAllKeys()), result(store.getAll())]);
		return keys
			.map((k, i): [string, number] => [String(k), counts[i]])
			.filter(([k]) => k.startsWith(DIRTY));
	} finally {
		db.close();
	}
}

/** The user's documents kept in this browser; `dirty` ones have edits that aren't on the server. */
export async function copies(user: string): Promise<{ id: string; dirty: boolean }[]> {
	const mine = (await databases()).filter((n) => n.startsWith(prefix(user)));
	const last = lastKeys(prefix(user)).map((k) => k.slice(LAST.length, k.lastIndexOf(':')));
	return Promise.all(
		[...new Set([...mine, ...last])].map(async (n) => ({
			id: n.slice(prefix(user).length),
			dirty: last.includes(n) || (await dirtyMarks(n)).length > 0
		}))
	);
}
/** Documents that were the user's own and aren't any more (moved into a team): their copies in this
 *  browser must not be taken for the last ones (see `#orphaned`). */
export async function disown(user: string, docs: { id: string; owner: string }[]) {
	const all = await databases();
	for (const { id, owner } of docs) {
		const name = prefix(user) + id;
		if (owner === user || !all.includes(name)) continue;
		const db = await result(indexedDB.open(name));
		try {
			if (!db.objectStoreNames.contains('custom')) continue;
			const store = db.transaction('custom', 'readwrite').objectStore('custom');
			if ((await result(store.get('role'))) === 'owner') await result(store.put('admin', 'role'));
		} finally {
			db.close();
		}
	}
}
export async function dropCopy(user: string, id: string) {
	for (const k of lastKeys(`${prefix(user)}${id}:`)) localStorage.removeItem(k);
	await clearDocument(prefix(user) + id);
}

// Chromium throws away what IndexedDB hasn't written yet when a page is left. `localStorage` writes
// at once, so the edits that aren't confirmed by then go there as well, until the next opening.

const LAST = 'last:'; // + the database's name + ':' + the tab
const LONGEST_LAST = 2_000_000; // browsers allow about 5 MB for everything

function lastKeys(of: string): string[] {
	try {
		return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter((k) =>
			k.startsWith(LAST + of)
		);
	} catch {
		return []; // switched off
	}
}

async function hasIndexedDB() {
	try {
		(await result(indexedDB.open('wolframe-probe'))).close();
		return true;
	} catch {
		return false; // switched off, or a private window
	}
}

// ---- one open document ----

export class Sync {
	readonly doc = new Y.Doc();
	/** The copy of this browser is loaded (there may be none yet, see `ready`). */
	readonly loaded: Promise<void>;
	/** This tab: the server doesn't send its own edits back. */
	readonly client = crypto.randomUUID();
	/** The others who have it open. */
	readonly here: Here;
	/** Its title, main file or owner changed. */
	onmeta = () => {};
	/** Something was committed, pushed or pulled. */
	ongit = () => {};
	#role: 'owner' | 'write' | 'read' | null = null;
	/** The role at the last answer, also of an earlier opening; `admin` for the owner's role in a
	 *  document that belongs to a team. */
	#remembered: string | null = null;
	#stored = true;
	#reached = false;

	#trouble: Trouble['status'] | null = null;
	#lowered = false;
	/** Edits made here that the server hasn't confirmed. */
	#pending: Uint8Array[] = [];
	/** Send all the server lacks, not only `#pending`. */
	#full = false;
	/** All of it is missing on the server. */
	#orphan = false;
	#serverSv: Uint8Array | undefined;
	#seq = 0;
	#edits = 0;
	/** Marks left by earlier tabs, whose edits are in our copy. */
	#oldMarks: [string, number][] = [];

	#copy: IndexeddbPersistence | null = null;
	#writes: Promise<unknown> = Promise.resolve();
	#events: EventSource | null = null;
	#streamAt = 0;
	#streamFails = 0;
	#fails = 0;
	#sendTimer: ReturnType<typeof setTimeout> | undefined;
	#retryTimer: ReturnType<typeof setTimeout> | undefined;
	#firstPending = 0;
	#cursorTimer: ReturnType<typeof setTimeout> | undefined;
	/** The others don't know yet where we are. */
	#due = false;
	#working: Promise<void> | null = null;
	#again = false;
	#closed = false;

	#update = () => {};
	#subscribe = createSubscriber((update) => {
		this.#update = update;
		return () => (this.#update = () => {});
	});

	constructor(
		readonly user: string,
		readonly id: string,
		readonly net: Net
	) {
		this.here = new Here(this.doc, user, () => this.#moved());
		this.loaded = this.#load();
		this.doc.on('update', this.#onUpdate);
		if (typeof window !== 'undefined') {
			window.addEventListener('online', this.retry);
			window.addEventListener('focus', this.retry);
			window.addEventListener('pagehide', this.leaving);
			document.addEventListener('visibilitychange', this.#onVisibility);
		}
	}

	// ---- what the page shows ----

	get status(): Status {
		this.#subscribe();
		if (this.#trouble) return this.#trouble;
		return this.#reached && !this.#pending.length && !this.#full ? 'saved' : 'saving';
	}
	/** Null until the server has answered. */
	get role() {
		this.#subscribe();
		return this.#role;
	}
	/** `refused` means only that writing isn't allowed any more. */
	get lowered() {
		this.#subscribe();
		return this.#trouble === 'refused' && this.#lowered;
	}
	/** Also before the server has answered, if it was so the last time. */
	get onlyReads() {
		this.#subscribe();
		return (this.#role ?? this.#remembered) === 'read';
	}
	/** There is something to show: a copy, or the server's answer. */
	get ready() {
		this.#subscribe();
		return this.#reached || this.doc.getMap('files').size > 0;
	}
	/** Edits are here that the server doesn't have. */
	get unsent() {
		this.#subscribe();
		return this.#pending.length > 0 || this.#oldMarks.length > 0 || this.#orphan;
	}
	/** False: this browser can't keep a copy, unsent edits are gone with the tab. */
	get stored() {
		this.#subscribe();
		return this.#stored;
	}

	// ---- the copy ----

	async #load() {
		const name = prefix(this.user) + this.id;
		if (await hasIndexedDB()) {
			// the marks first: every edit they stand for is then in what is loaded
			this.#oldMarks = await dirtyMarks(name).catch(() => []);
			if (this.#closed) return;
			const copy = (this.#copy = new IndexeddbPersistence(name, this.doc));
			this.#guard(copy);
			await copy.whenSynced;
			this.#remembered = (await copy.get('role').catch(() => null)) ?? null;
		} else this.#stored = false;
		if (this.#closed) return;
		this.#loadLast(name);
		// Comparing state vectors would miss deletions, so what was here is always offered
		this.#full = this.doc.store.clients.size > 0;
		this.#update();
		this.#kick();
	}
	/** The copy can be closed or deleted under us (site data deleted, another tab signs out). Yjs
	 *  passes on what a listener throws, so the editor would stop taking part without a word. */
	#guard(copy: IndexeddbPersistence) {
		const store = copy._storeUpdate;
		this.doc.off('update', store);
		copy._storeUpdate = (update, origin) => {
			try {
				store(update, origin);
			} catch {
				this.#copy = null;
				this.#stored = false;
				void copy.destroy().catch(() => {});
				this.#update();
			}
		};
		this.doc.on('update', copy._storeUpdate);
	}
	/** Edits that an earlier page could only keep in `localStorage`. */
	#loadLast(name: string) {
		for (const key of lastKeys(`${name}:`)) {
			try {
				// taken for an edit made here: marked, kept in the copy, and sent
				Y.applyUpdate(this.doc, Uint8Array.fromBase64(localStorage.getItem(key)!));
			} catch (e) {
				console.error(e);
			}
			this.#write(async () => localStorage.removeItem(key));
			if (!this.#copy) localStorage.removeItem(key);
		}
	}
	/** One after the other; a failure means that nothing is kept (e.g. the disk is full). */
	#write(fn: (copy: IndexeddbPersistence) => Promise<unknown>) {
		const copy = this.#copy;
		if (!copy) return;
		this.#writes = this.#writes
			.then(() => fn(copy))
			.catch(() => {
				this.#stored = false;
				this.#update();
			});
	}
	#mark() {
		const count = ++this.#edits;
		this.#write((c) => c.set(DIRTY + this.client, count));
	}
	#unmark() {
		const old = this.#oldMarks;
		this.#oldMarks = [];
		this.#write((c) => c.del(DIRTY + this.client));
		for (const k of lastKeys(`${prefix(this.user)}${this.id}:${this.client}`))
			localStorage.removeItem(k);
		// a tab that is still open may have made more edits since: then its mark stays
		for (const [key, count] of old)
			this.#write(async (c) => {
				const store = c.db!.transaction('custom', 'readwrite').objectStore('custom');
				if ((await result(store.get(key))) === count) await result(store.delete(key));
			});
	}

	// ---- edits ----

	#onUpdate = (update: Uint8Array, origin: unknown) => {
		if (origin === this || (this.#copy && origin === this.#copy)) return;
		if (!this.#pending.length) this.#firstPending = Date.now();
		this.#pending.push(update);
		this.#mark();
		this.#update();
		clearTimeout(this.#sendTimer);
		const { tempo } = this.net;
		const [wait, atMost] = this.here.alone
			? [WAIT, WAIT_AT_MOST]
			: [WAIT_TOGETHER, WAIT_TOGETHER_AT_MOST];
		const left = this.#firstPending + atMost * tempo - Date.now();
		this.#sendTimer = setTimeout(this.#kick, Math.max(0, Math.min(wait * tempo, left)));
	};
	/** The cursor goes to the others, but not before the text it stands in: they couldn't place it. */
	#moved = () => {
		if (this.#cursorTimer || this.here.alone || this.#closed) return;
		this.#cursorTimer = setTimeout(() => {
			this.#cursorTimer = undefined;
			if (this.here.alone || this.#closed || !this.#events) return;
			this.#due = this.#pending.length > 0;
			if (this.#due) return; // `#push` comes back to it
			const body = JSON.stringify({
				client: this.client,
				cursor: this.here.cursor,
				file: this.here.file
			});
			this.net
				.fetch(`/api/doc/${this.id}/here`, {
					method: 'POST',
					redirect: 'manual',
					body,
					headers: { 'content-type': 'application/json' }
				})
				.catch(() => {});
		}, CURSOR * this.net.tempo);
	};
	/** Leaving the tab may be the last thing that happens to it. */
	#onVisibility = () => {
		if (document.visibilityState === 'hidden') this.leaving();
		else if (document.visibilityState === 'visible') this.retry();
	};

	/** The page may be gone in a moment: there is only time for what needs no answer first. Whatever
	 *  arrives twice changes nothing. */
	leaving = () => {
		if (!this.#pending.length || this.#closed) return;
		const body = Y.mergeUpdates(this.#pending) as Uint8Array<ArrayBuffer>;
		this.net
			.fetch(`/api/doc/${this.id}/updates?client=${this.client}`, {
				method: 'POST',
				redirect: 'manual',
				body,
				headers: { 'content-type': 'application/octet-stream' },
				keepalive: body.length < 60_000 // browsers refuse more
			})
			.catch(() => {});
		try {
			if (body.length < LONGEST_LAST)
				localStorage.setItem(
					`${LAST}${prefix(this.user)}${this.id}:${this.client}`,
					body.toBase64()
				);
		} catch {
			// full or switched off
		}
	};

	// ---- the server ----

	async #ask(path: string, init: RequestInit = {}) {
		let r: Response;
		try {
			r = await this.net.fetch(`/api/doc/${this.id}/${path}`, {
				redirect: 'manual', // Authelia sends whoever isn't signed in to its page
				signal: AbortSignal.timeout(120_000),
				...init
			});
		} catch {
			noteRequest(init.method ?? 'GET', `/api/doc/${this.id}/${path}`, 0);
			throw new Trouble('offline');
		}
		noted(r, `/api/doc/${this.id}/${path}`, init.method);
		if (r.type === 'opaqueredirect' || (r.status >= 300 && r.status < 400) || r.status === 401)
			throw new Trouble('signin');
		if (r.status === 403 || r.status === 404)
			throw new Trouble('refused', r.status === 403 && init.method === 'POST');
		return r;
	}

	/** Fetches what we lack, then listens for more. */
	async #pull() {
		const sv = Y.encodeStateVector(this.doc).toBase64();
		const r = await this.#ask(
			`state${sv.length > LONGEST_SV ? '' : `?sv=${encodeURIComponent(sv)}`}`
		);
		const s = r.ok ? await r.json().catch(() => null) : null;
		if (!s) throw new Trouble('offline');
		if (this.#closed) return;
		Y.applyUpdate(this.doc, Uint8Array.fromBase64(s.update), this);
		this.#role = s.role;
		this.#remember(s.role === 'owner' && !s.own ? 'admin' : s.role);
		this.#serverSv = Uint8Array.fromBase64(s.sv);
		// the server knows less than it did (restored from a backup), or less than we do
		if (s.seq < this.#seq || this.#ahead()) this.#full = true;
		this.#seq = s.seq;
		this.#reached = true;
		// nothing of ours can be missing for someone who could never write
		if (s.role === 'read' && !this.unsent) this.#full = false;
		this.#listen();
	}
	#remember(role: string) {
		if (role === this.#remembered) return;
		this.#remembered = role;
		this.#write((c) => c.set('role', role));
	}
	#ahead() {
		const theirs = Y.decodeStateVector(this.#serverSv!);
		return [...Y.decodeStateVector(Y.encodeStateVector(this.doc))].some(
			([client, clock]) => clock > (theirs.get(client) ?? 0)
		);
	}

	#listen() {
		const { EventSource } = this.net;
		const es = new EventSource(
			`/api/doc/${this.id}/events?after=${this.#seq}&client=${this.client}`
		);
		this.#events = es;
		this.#streamAt = Date.now();
		es.addEventListener('message', (e) => {
			if (es !== this.#events) return;
			Y.applyUpdate(this.doc, Uint8Array.fromBase64(e.data), this);
			this.#seq = Math.max(this.#seq, Number(e.lastEventId));
			// it builds on something that never came
			if (this.doc.store.pendingStructs || this.doc.store.pendingDs) this.#relisten();
		});
		es.addEventListener('resync', () => {
			// (whoever only reads has nothing the server could lack)
			if (this.#role !== 'read' || this.unsent) this.#full = true;
			this.#relisten();
		});
		const on = (event: string, fn: (data: never) => void) =>
			es.addEventListener(event, (e) => es === this.#events && fn(JSON.parse(e.data) as never));
		on('who', (all) => (this.here.reset(all), this.#moved()));
		on('here', (tab: Tab) => {
			const was = this.here.alone;
			this.here.set(tab);
			if (was) this.#moved();
		});
		on('gone', (n) => this.here.remove(n));
		on('git', () => this.ongit());
		on('meta', (now: { owner: string } | null) => {
			// moved into a team
			if (now && now.owner !== this.user && this.#remembered === 'owner') this.#remember('admin');
			this.onmeta();
		});
		// The stream ends every few minutes. Asking for the state instead of letting the browser
		// reconnect tells us why, if it doesn't work.
		es.addEventListener('error', () => es === this.#events && this.#relisten());
	}
	#relisten() {
		this.#events?.close();
		this.#events = null;
		if (this.#closed) return;
		if (Date.now() - this.#streamAt > STREAM_LIVES * this.net.tempo) {
			this.#streamFails = 0;
			this.#kick();
		} else this.#later(this.#streamFails++);
	}

	async #push() {
		const count = this.#pending.length;
		const full = this.#full;
		const body = full
			? Y.encodeStateAsUpdate(this.doc, this.#serverSv)
			: Y.mergeUpdates(this.#pending.slice(0, count));
		const r = await this.#ask(`updates?client=${this.client}`, {
			method: 'POST',
			body: body as Uint8Array<ArrayBuffer>,
			headers: { 'content-type': 'application/octet-stream' },
			keepalive: body.length < 60_000 // still sent when the tab closes
		});
		if (!r.ok) {
			// 409: it builds on edits the server lost. `#pull` sees that and sends all it lacks.
			this.#events?.close();
			this.#events = null;
			throw new Trouble('offline');
		}
		const { seq } = await r.json().catch(() => {
			throw new Trouble('offline');
		});
		this.#seq = Math.max(this.#seq, seq ?? 0);
		this.#pending.splice(0, count);
		this.#firstPending = Date.now();
		if (full) this.#full = this.#orphan = false;
		if (!this.#pending.length) this.#unmark();
		if (this.#due) this.#moved();
	}

	/** Brings both sides together; only one at a time. */
	#kick = () => {
		clearTimeout(this.#sendTimer);
		clearTimeout(this.#retryTimer);
		this.#again = true;
		if (this.#closed) return;
		this.#working ??= this.#work().finally(() => {
			this.#working = null;
			if (this.#again) this.#kick(); // asked for while it was ending
		});
	};
	async #work() {
		while (this.#again) {
			this.#again = false;
			try {
				if (!this.#events) await this.#pull();
				if (this.#full || this.#pending.length)
					await this.#push().catch(async (e) => {
						// is reading still possible? (throws if not)
						if (e instanceof Trouble && e.edit && this.#role !== 'read') {
							this.#events?.close();
							this.#events = null;
							await this.#pull();
						}
						throw e;
					});
				this.#fails = 0;
				this.#trouble = null;
			} catch (e) {
				if (!(e instanceof Trouble)) console.error(e);
				this.#trouble = e instanceof Trouble ? e.status : 'offline';
				this.#lowered = e instanceof Trouble && e.edit && this.#role === 'read';
				this.#again = false;
				this.here.reset([]);
				if (this.#trouble === 'refused') this.#orphaned();
				this.#later(this.#fails++);
			}
			this.#update();
		}
	}
	/** Nobody takes a document from its owner (an admin of a team isn't one): the server has lost it
	 *  (restored from a backup), and this copy may be the last one. */
	#orphaned() {
		if (this.#remembered !== 'owner' || this.#orphan || !this.doc.getMap('files').size) return;
		this.#orphan = this.#full = true;
		this.#mark();
	}
	#later(fails: number) {
		if (this.#closed) return;
		clearTimeout(this.#retryTimer);
		const wait = Math.min(1000 * 2 ** fails, RETRY_AT_MOST) * this.net.tempo;
		this.#retryTimer = setTimeout(this.#kick, wait);
	}
	/** Tries again at once if something was wrong. */
	retry = () => {
		if (!this.#trouble && this.#events) return;
		this.#fails = this.#streamFails = 0;
		this.#kick();
	};

	/** Resolves when the first try to send everything has ended, well or not. */
	async tried() {
		await this.loaded;
		await this.#working;
	}
	/** Sends what is left if that works at once; otherwise the copy is sent at the next opening. */
	async close() {
		if (this.#closed) return;
		await this.loaded.catch(() => {});
		if (this.#pending.length && !this.#trouble) {
			this.#kick();
			await Promise.race([this.#working, new Promise((r) => setTimeout(r, 3000))]);
		}
		this.#closed = true;
		clearTimeout(this.#sendTimer);
		clearTimeout(this.#retryTimer);
		clearTimeout(this.#cursorTimer);
		this.#events?.close();
		this.#events = null;
		this.doc.off('update', this.#onUpdate);
		if (typeof window !== 'undefined') {
			window.removeEventListener('online', this.retry);
			window.removeEventListener('focus', this.retry);
			window.removeEventListener('pagehide', this.leaving);
			document.removeEventListener('visibilitychange', this.#onVisibility);
		}
		await this.#writes;
		await this.#copy?.destroy();
		this.doc.destroy();
		// no longer ours to read, and nothing in it is missing elsewhere
		if (this.#trouble === 'refused' && !this.unsent) await dropCopy(this.user, this.id);
	}
	/** Closes and deletes the copy: its unsent edits were saved elsewhere. */
	async discard() {
		this.#pending = [];
		this.#full = this.#orphan = false;
		await this.close();
		await dropCopy(this.user, this.id);
	}
}

export const openDoc = (user: string, id: string, net: Partial<Net> = {}): Sync =>
	new Sync(user, id, {
		fetch: (url, init) => fetch(url, init),
		EventSource: globalThis.EventSource,
		tempo: 1,
		...net
	});

/** Sends the edits of documents that aren't open. `left`: that many still have some. */
export async function sendLeft(user: string, net: Partial<Net> = {}) {
	let [sent, left] = [0, 0];
	for (const { id, dirty } of await copies(user)) {
		if (!dirty) continue;
		const s = openDoc(user, id, net);
		await s.tried().catch(console.error);
		if (s.status === 'saved' && !s.unsent) sent++;
		else left++;
		await s.close();
	}
	return { sent, left };
}
