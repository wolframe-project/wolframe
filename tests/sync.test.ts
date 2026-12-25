import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import * as Y from 'yjs';
import { addText, files } from '../src/lib/project.ts';
import { copies, disown, dropCopy, openDoc, sendLeft, type Sync } from '../src/lib/sync.ts';

/** Repeatable randomness. */
const random = (seed: number) => () => {
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** The server's side of one document, with everything that can go wrong on the way. */
class Fake {
	doc = new Y.Doc();
	log: { data: Uint8Array; client: string | null }[] = [];
	streams = new Set<Events>();
	/** Called per request: a status to answer instead, 'lost' (never arrives), 'late' (arrives, the
	 *  answer is lost) or 'twice'. */
	trouble: (method: string, path: string) => number | 'lost' | 'late' | 'twice' | null = () => null;
	role = 'owner';
	/** The document belongs to nobody but the user. */
	own = true;
	/** Old edits aren't given to who only reads: they are told to ask for the state. */
	strict = false;
	/** What was sent about cursors. */
	cursors: unknown[] = [];
	requests: string[] = [];

	constructor() {
		addText(this.doc, 'main.typ', 'start');
		this.log.push({ data: Y.encodeStateAsUpdate(this.doc), client: null });
	}
	get text() {
		return files(this.doc)[0].text!;
	}
	/** An edit from elsewhere. */
	edit(fn: (t: Y.Text) => void) {
		const sv = Y.encodeStateVector(this.doc);
		fn(this.text);
		this.store(Y.encodeStateAsUpdate(this.doc, sv), null);
	}
	store(data: Uint8Array, client: string | null) {
		this.log.push({ data, client });
		for (const s of this.streams) if (s.client !== client) s.send(this.log.length, data);
	}
	fetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
		const u = new URL(url, 'http://x');
		const method = init.method ?? 'GET';
		this.requests.push(`${method} ${u.pathname.split('/').pop()}`);
		const t = this.trouble(method, u.pathname);
		await Bun.sleep(0);
		if (t === 'lost') throw new TypeError('network');
		if (typeof t === 'number')
			return new Response(null, {
				status: t,
				headers: t === 302 ? { location: 'https://auth' } : {}
			});
		let r = this.answer(method, u, init);
		if (t === 'twice') r = this.answer(method, u, init);
		if (t === 'late') throw new TypeError('network');
		return r;
	};
	answer(method: string, u: URL, init: RequestInit) {
		if (u.pathname.endsWith('/state')) {
			const sv = u.searchParams.get('sv');
			return Response.json({
				update: Y.encodeStateAsUpdate(
					this.doc,
					sv ? Uint8Array.fromBase64(sv) : undefined
				).toBase64(),
				sv: Y.encodeStateVector(this.doc).toBase64(),
				seq: this.log.length,
				role: this.role,
				own: this.own
			});
		}
		if (u.pathname.endsWith('/here')) {
			this.cursors.push({ ...JSON.parse(String(init.body)), after: this.log.length });
			return Response.json({});
		}
		if (method === 'POST' && this.role === 'read') return new Response(null, { status: 403 });
		let change: Uint8Array | null = null;
		const before = Y.encodeStateAsUpdate(this.doc);
		this.doc.once('update', (x: Uint8Array) => (change = x));
		Y.applyUpdate(this.doc, init.body as Uint8Array);
		if (this.doc.store.pendingStructs || this.doc.store.pendingDs) {
			this.doc = new Y.Doc();
			Y.applyUpdate(this.doc, before);
			return new Response(null, { status: 409 });
		}
		if (change) this.store(change, u.searchParams.get('client'));
		return Response.json({ seq: change ? this.log.length : null });
	}
	tell(event: string, data: unknown) {
		for (const s of this.streams)
			s.dispatchEvent(new MessageEvent(event, { data: JSON.stringify(data) }));
	}
	cut() {
		for (const s of [...this.streams]) s.fail();
	}
	Events = ((server: Fake) =>
		class extends Events {
			constructor(url: string) {
				super(url, server);
			}
		})(this);
}
class Events extends EventTarget {
	client: string | null;
	constructor(
		url: string,
		public server: Fake
	) {
		super();
		const q = new URL(url, 'http://x').searchParams;
		this.client = q.get('client');
		const after = Number(q.get('after'));
		server.streams.add(this);
		if (after > server.log.length || (server.strict && after < server.log.length)) {
			queueMicrotask(() => this.dispatchEvent(new Event('resync')));
			return;
		}
		server.log
			.slice(after)
			.forEach((e, i) => e.client !== this.client && this.send(after + i + 1, e.data));
	}
	send(seq: number, data: Uint8Array) {
		setTimeout(() => {
			if (this.server.streams.has(this))
				this.dispatchEvent(
					new MessageEvent('message', { data: data.toBase64(), lastEventId: String(seq) })
				);
		});
	}
	fail() {
		this.close();
		this.dispatchEvent(new Event('error'));
	}
	close() {
		this.server.streams.delete(this);
	}
}

let opened: Sync[] = [];
let n = 0;
const fresh = () => `doc${++n}`;
async function open(server: Fake, id: string, user = 'ana') {
	const s = openDoc(user, id, {
		fetch: server.fetch,
		EventSource: server.Events as unknown as typeof EventSource,
		tempo: 0.01
	});
	opened.push(s);
	await s.loaded;
	return s;
}
afterEach(async () => {
	await Promise.all(opened.map((s) => s.close()));
	opened = [];
});
async function until(what: () => unknown, ms = 3000) {
	const end = Date.now() + ms;
	while (!what()) {
		if (Date.now() > end) throw new Error(`waited in vain for ${what}`);
		await Bun.sleep(2);
	}
}
const text = (s: Sync) => files(s.doc)[0]?.text as Y.Text;
const saved = (s: Sync) => until(() => s.status === 'saved');

describe('the usual way', () => {
	test('gets the document, sends edits, hears of others', async () => {
		const server = new Fake();
		const s = await open(server, fresh());
		await saved(s);
		expect(text(s).toString()).toBe('start');
		text(s).insert(5, '!');
		expect(s.status).toBe('saving');
		await saved(s);
		expect(server.text.toString()).toBe('start!');
		server.edit((t) => t.insert(0, '> '));
		await until(() => text(s).toString() === '> start!');
	});
	test('a reader who missed something asks for the state once, and sends nothing', async () => {
		const server = new Fake();
		server.role = 'read';
		server.own = false;
		server.strict = true;
		// an edit comes between the state and the stream
		let edited = false;
		const real = server.Events;
		server.Events = class extends real {
			constructor(url: string) {
				if (!edited) server.edit((t) => t.insert(0, '> '));
				edited = true;
				super(url);
			}
		} as typeof server.Events;
		const s = await open(server, fresh());
		await until(() => text(s)?.toString() === '> start');
		await saved(s);
		await Bun.sleep(100);
		expect(server.requests.filter((r) => r !== 'POST here')).toEqual(['GET state', 'GET state']);
		server.edit((t) => t.insert(0, '> '));
		await until(() => text(s).toString() === '> > start');
	});
	test('typing is sent together, not letter by letter', async () => {
		const server = new Fake();
		const s = await open(server, fresh());
		await saved(s);
		const before = server.log.length;
		for (const c of 'hello') text(s).insert(0, c);
		await saved(s);
		expect(server.log.length).toBe(before + 1);
	});
	test('someone who may only read sends nothing', async () => {
		const server = new Fake();
		server.role = 'read';
		const s = await open(server, fresh());
		await saved(s);
		expect(s.role).toBe('read');
		expect(server.requests.filter((r) => r.startsWith('POST'))).toEqual([]);
	});
});

describe('trouble', () => {
	test('200 rounds of random trouble: both sides end equal', async () => {
		for (const seed of [1, 2, 3, 4]) {
			const r = random(seed);
			const server = new Fake();
			const id = fresh();
			const clients = [await open(server, id), await open(server, id, 'ben')];
			server.trouble = () =>
				r() < 0.45
					? (['lost', 'late', 'twice', 500, 502, 401, 302, 409] as const)[Math.floor(r() * 8)]
					: null;
			for (let i = 0; i < 50; i++) {
				for (const c of clients) {
					const t = text(c);
					if (!t) continue; // nothing arrived yet
					const at = Math.floor(r() * (t.length + 1));
					if (r() < 0.35 && t.length > at) t.delete(at, Math.min(3, t.length - at));
					else t.insert(at, String.fromCharCode(97 + Math.floor(r() * 26)));
				}
				if (r() < 0.2) server.edit((t) => t.insert(0, '#'));
				if (r() < 0.1) server.cut();
				await Bun.sleep(r() < 0.5 ? 0 : 4);
			}
			// typed while nothing is reliable yet, and not deleted again
			await until(() => clients.every(text));
			clients.forEach((c, i) => text(c).insert(0, ['ANA', 'BEN'][i]));
			server.trouble = () => null;
			for (const c of clients) c.retry();
			const all = () => [server.text, ...clients.map(text)].map((t) => t.toString());
			await until(() => clients.every((c) => c.status === 'saved') && new Set(all()).size === 1);
			expect(server.text.toString()).toContain('ANA');
			expect(server.text.toString()).toContain('BEN');
		}
	}, 30_000);
	test('offline: says so, keeps the edits, and sends them later, deletions too', async () => {
		const server = new Fake();
		const s = await open(server, fresh());
		await saved(s);
		server.trouble = () => 'lost';
		text(s).delete(0, 2);
		await until(() => s.status === 'offline');
		expect(server.text.toString()).toBe('start');
		server.trouble = () => null;
		s.retry();
		await saved(s);
		expect(server.text.toString()).toBe('art');
	});
	test('typed and closed at once: the next opening sends it', async () => {
		const server = new Fake();
		const id = fresh();
		const s = await open(server, id);
		await saved(s);
		server.trouble = () => 'lost';
		text(s).insert(0, 'last ');
		text(s).delete(9, 1);
		await s.close();
		expect(server.text.toString()).toBe('start');
		server.trouble = () => null;
		const again = await open(server, id);
		expect(text(again).toString()).toBe('last star');
		await saved(again);
		expect(server.text.toString()).toBe('last star');
	});
	describe('leaving the page', () => {
		const kept = new Map<string, string>();
		beforeEach(() => {
			kept.clear();
			globalThis.localStorage = {
				getItem: (k: string) => kept.get(k) ?? null,
				setItem: (k: string, v: string) => void kept.set(k, v),
				removeItem: (k: string) => void kept.delete(k),
				key: (i: number) => [...kept.keys()][i] ?? null,
				get length() {
					return kept.size;
				}
			} as Storage;
		});
		afterEach(() => {
			delete (globalThis as { localStorage?: Storage }).localStorage;
		});
		/** What a browser does that throws the last writes away with the page. */
		const loseCopy = (id: string) =>
			new Promise((ok) => (indexedDB.deleteDatabase(`wolframe:ana:${id}`).onsuccess = ok));

		test('sends at once, even if the stream was closed before', async () => {
			const server = new Fake();
			const s = await open(server, fresh());
			await until(() => s.status === 'saved');
			server.cut();
			server.requests = [];
			files(s.doc)[0].text!.insert(0, 'last ');
			s.leaving();
			expect(server.requests).toContain('POST updates');
			await until(() => server.text.toString() === 'last start');
			// the tab was only hidden: once confirmed, nothing has to be kept
			await until(() => s.status === 'saved' && !kept.size);
		});
		test('what could not be sent is there at the next opening, and is sent then', async () => {
			const server = new Fake();
			const id = fresh();
			const s = await open(server, id);
			await until(() => s.status === 'saved');
			server.trouble = () => 'lost';
			files(s.doc)[0].text!.insert(0, 'last ');
			s.leaving();
			await s.close();
			await loseCopy(id);
			expect((await copies('ana')).find((c) => c.id === id)).toEqual({ id, dirty: true });
			expect((await copies('ben')).find((c) => c.id === id)).toBeUndefined();
			server.trouble = () => null;
			const again = await open(server, id);
			await until(() => again.status === 'saved');
			expect(server.text.toString()).toBe('last start');
			await until(() => !kept.size);
			await again.close();
			expect((await copies('ana')).find((c) => c.id === id)?.dirty).toBe(false);
		});
		test('nothing is kept without need, and it goes with the copy', async () => {
			const server = new Fake();
			const id = fresh();
			const s = await open(server, id);
			await until(() => s.status === 'saved');
			s.leaving();
			expect(kept.size).toBe(0);
			server.trouble = () => 'lost';
			files(s.doc)[0].text!.insert(0, 'last ');
			s.leaving();
			expect(kept.size).toBe(1);
			await s.close();
			await dropCopy('ana', id);
			expect(kept.size).toBe(0);
		});
	});
	test('a deletion alone, made offline before closing, arrives', async () => {
		const server = new Fake();
		const id = fresh();
		const s = await open(server, id);
		await saved(s);
		server.trouble = () => 'lost';
		text(s).delete(0, 1);
		await s.close();
		server.trouble = () => null;
		await saved(await open(server, id));
		expect(server.text.toString()).toBe('tart');
	});
	for (const status of [302, 401])
		test(`${status}: asks to sign in, loses nothing, goes on afterwards`, async () => {
			const server = new Fake();
			const s = await open(server, fresh());
			await saved(s);
			server.trouble = () => status;
			text(s).insert(0, 'x');
			await until(() => s.status === 'signin');
			text(s).insert(0, 'y');
			await Bun.sleep(20);
			expect(s.status).toBe('signin');
			server.trouble = () => null;
			s.retry();
			await saved(s);
			expect(server.text.toString()).toBe('yxstart');
		});
	for (const status of [403, 404])
		test(`${status}: refused, with the text still there and known as unsent`, async () => {
			const server = new Fake();
			const id = fresh();
			const s = await open(server, id);
			await saved(s);
			server.trouble = () => status;
			text(s).insert(0, 'mine ');
			await until(() => s.status === 'refused');
			expect(text(s).toString()).toBe('mine start');
			expect(s.unsent).toBe(true);
			// (reading isn't possible either)
			expect(s.lowered).toBe(false);
			await s.close();
			expect(await copies('ana')).toContainEqual({ id, dirty: true });
		});
	test('lowered to reader with unsent edits: told apart from having no access', async () => {
		const server = new Fake();
		const s = await open(server, fresh());
		await saved(s);
		server.role = 'read';
		server.own = false;
		text(s).insert(0, 'mine ');
		await until(() => s.status === 'refused');
		expect(s.lowered).toBe(true);
		expect([s.role, s.unsent]).toEqual(['read', true]);
	});
	test('gone from the server (restored from a backup): the owner keeps the copy, as unsent', async () => {
		const server = new Fake();
		const id = fresh();
		const s = await open(server, id);
		await saved(s);
		await s.close();
		server.trouble = () => 404;
		const again = await open(server, id);
		await until(() => again.status === 'refused');
		expect(again.unsent).toBe(true);
		expect(text(again).toString()).toBe('start');
		await again.close();
		expect(await copies('ana')).toContainEqual({ id, dirty: true });
		// it was a mistake: all is well again
		server.trouble = () => null;
		const back = await open(server, id);
		await saved(back);
		await back.close();
		expect(await copies('ana')).toContainEqual({ id, dirty: false });
	});
	test('an admin taken out of a team loses the copy, they never owned the document', async () => {
		const server = new Fake();
		server.own = false;
		const id = fresh();
		const s = await open(server, id);
		await saved(s);
		expect(s.role).toBe('owner');
		await s.close();
		server.trouble = () => 404;
		const again = await open(server, id);
		await until(() => again.status === 'refused');
		expect(again.unsent).toBe(false);
		await again.close();
		expect((await copies('ana')).some((c) => c.id === id)).toBe(false);
	});
	test('a document that moved into a team is nobody’s own any more, open or closed', async () => {
		for (const open_ of [true, false]) {
			const server = new Fake();
			const id = fresh();
			const s = await open(server, id);
			await saved(s);
			if (open_) server.tell('meta', { owner: 'team:x' });
			await s.close();
			if (!open_) await disown('ana', [{ id, owner: 'team:x' }]);
			server.trouble = () => 404;
			const again = await open(server, id);
			await until(() => again.status === 'refused');
			expect(again.unsent).toBe(false);
			await again.close();
			expect((await copies('ana')).some((c) => c.id === id)).toBe(false);
		}
	});
	test('who could only read last time can only read until the server says otherwise', async () => {
		const server = new Fake();
		server.role = 'read';
		const id = fresh();
		const s = await open(server, id);
		await saved(s);
		await s.close();
		server.trouble = () => 'lost';
		const again = await open(server, id);
		await until(() => again.status === 'offline');
		expect([again.role, again.onlyReads]).toEqual([null, true]);
		await again.close();
	});
	test('the copy is deleted under an open tab: typing goes on and is sent', async () => {
		const server = new Fake();
		const id = fresh();
		const s = await open(server, id);
		await saved(s);
		await dropCopy('ana', id);
		for (const c of ' on') text(s).insert(text(s).length, c); // must not throw
		await saved(s);
		expect(server.text.toString()).toBe('start on');
		expect(s.stored).toBe(false);
	});
	test('a refused copy with nothing unsent is deleted', async () => {
		const server = new Fake();
		server.role = 'write';
		const id = fresh();
		const s = await open(server, id);
		await saved(s);
		server.trouble = () => 404;
		server.cut();
		await until(() => s.status === 'refused');
		expect(s.unsent).toBe(false);
		await s.close();
		expect((await copies('ana')).some((c) => c.id === id)).toBe(false);
	});
	test('a server restored from an older backup gets everything back', async () => {
		const server = new Fake();
		const s = await open(server, fresh());
		await saved(s);
		const old = Y.encodeStateAsUpdate(server.doc);
		text(s).insert(5, ' one');
		await saved(s);
		server.doc = new Y.Doc();
		Y.applyUpdate(server.doc, old);
		server.log.length = 1;
		text(s).insert(9, ' two');
		await until(() => server.text.toString() === 'start one two');
		await saved(s);
	});
	test('restored from a backup while nobody types', async () => {
		const server = new Fake();
		const s = await open(server, fresh());
		await saved(s);
		const old = Y.encodeStateAsUpdate(server.doc);
		text(s).insert(5, ' one');
		await saved(s);
		server.doc = new Y.Doc();
		Y.applyUpdate(server.doc, old);
		server.log.length = 1;
		server.cut();
		await until(() => server.text.toString() === 'start one');
	});
});

describe('copies in the browser', () => {
	test('what was left unsent is sent without opening the document', async () => {
		const [one, two] = [new Fake(), new Fake()];
		const [a, b] = [fresh(), fresh()];
		for (const [server, id] of [
			[one, a],
			[two, b]
		] as const) {
			const s = await open(server, id, 'left');
			await saved(s);
			server.trouble = () => 'lost';
			text(s).insert(0, 'mine ');
			await s.close();
		}
		const net = {
			fetch: (u: string, i?: RequestInit) => (u.includes(a) ? one : two).fetch(u, i),
			EventSource: class {
				constructor(u: string) {
					return new (u.includes(a) ? one : two).Events(u);
				}
			} as unknown as typeof EventSource,
			tempo: 0.01
		};
		one.trouble = () => null;
		expect(await sendLeft('left', net)).toEqual({ sent: 1, left: 1 });
		expect(one.text.toString()).toBe('mine start');
		expect(two.text.toString()).toBe('start');
		two.trouble = () => null;
		expect(await sendLeft('left', net)).toEqual({ sent: 1, left: 0 });
		expect(two.text.toString()).toBe('mine start');
		expect(one.streams.size + two.streams.size).toBe(0);
		expect(await sendLeft('left', net)).toEqual({ sent: 0, left: 0 });
	});
	test('another user on the same browser gets nothing of it', async () => {
		const server = new Fake();
		const id = fresh();
		const s = await open(server, id);
		await saved(s);
		server.trouble = () => 'lost';
		text(s).insert(0, 'private ');
		await s.close();
		const other = await open(server, id, 'ben');
		expect(files(other.doc)).toEqual([]);
		expect((await copies('ben')).find((c) => c.id === id)?.dirty).toBe(false);
		expect((await copies('ana')).find((c) => c.id === id)?.dirty).toBe(true);
	});
	test('sent copies are not dirty', async () => {
		const server = new Fake();
		const id = fresh();
		const s = await open(server, id);
		await saved(s);
		text(s).insert(0, 'x');
		await until(() => s.unsent);
		await saved(s);
		await s.close();
		expect((await copies('ana')).find((c) => c.id === id)?.dirty).toBe(false);
	});
	test('a second tab that sent its copy does not hide what the first still has', async () => {
		const [cut, reachable] = [new Fake(), new Fake()];
		const id = fresh();
		const first = await open(cut, id);
		await saved(first);
		cut.trouble = () => 'lost';
		text(first).insert(0, 'x');
		await until(() => first.status === 'offline');
		const second = await open(reachable, id);
		await saved(second);
		await second.close();
		text(first).insert(0, 'y');
		await first.close();
		expect((await copies('ana')).find((c) => c.id === id)?.dirty).toBe(true);
	});
	test('the first tab types on while the second is sending: still marked', async () => {
		const [cut, reachable] = [new Fake(), new Fake()];
		const id = fresh();
		const first = await open(cut, id);
		await saved(first);
		cut.trouble = () => 'lost';
		text(first).insert(0, 'x');
		await until(() => first.status === 'offline');
		reachable.trouble = () => 'lost';
		const second = await open(reachable, id); // has read the mark
		text(first).insert(0, 'y');
		await Bun.sleep(20); // the new mark is written
		reachable.trouble = () => null;
		second.retry();
		await saved(second);
		await second.close();
		await first.close();
		expect((await copies('ana')).find((c) => c.id === id)?.dirty).toBe(true);
	});
	test('what an earlier tab left is no longer dirty once it is sent', async () => {
		const server = new Fake();
		const id = fresh();
		const s = await open(server, id);
		await saved(s);
		server.trouble = () => 'lost';
		text(s).insert(0, 'x');
		await s.close();
		expect((await copies('ana')).find((c) => c.id === id)?.dirty).toBe(true);
		server.trouble = () => null;
		const again = await open(server, id);
		await saved(again);
		await again.close();
		expect((await copies('ana')).find((c) => c.id === id)?.dirty).toBe(false);
	});
	test('without IndexedDB it still works, and says that nothing is kept', async () => {
		const real = indexedDB.open;
		indexedDB.open = () => {
			throw new DOMException('no', 'SecurityError');
		};
		try {
			const server = new Fake();
			const s = await open(server, fresh());
			await saved(s);
			expect(s.stored).toBe(false);
			text(s).insert(0, 'x');
			await saved(s);
			expect(server.text.toString()).toBe('xstart');
		} finally {
			indexedDB.open = real;
		}
	});
});

describe('others in the document', () => {
	const bob = { n: 7, user: 'bob', display: 'Bob', color: 1, cursor: null, file: null };
	const cursor = (s: Sync, at: number) =>
		s.here.setLocalStateField('cursor', {
			anchor: Y.createRelativePositionFromTypeIndex(text(s), at),
			head: Y.createRelativePositionFromTypeIndex(text(s), at)
		});
	test('alone, nothing is sent about cursors', async () => {
		const server = new Fake();
		const s = await open(server, fresh());
		await saved(s);
		server.tell('who', []);
		cursor(s, 1);
		text(s).insert(0, 'x');
		await saved(s);
		await Bun.sleep(20);
		expect(server.cursors).toEqual([]);
	});
	test('as soon as somebody comes, they learn where the cursor is', async () => {
		const server = new Fake();
		const s = await open(server, fresh());
		await saved(s);
		cursor(s, 1);
		server.tell('here', bob);
		await until(() => server.cursors.length === 1);
		expect(server.cursors[0]).toMatchObject({ client: s.client });
		expect(s.here.people).toEqual([{ user: 'bob', display: 'Bob', color: 1 }]);
		server.tell('gone', 7);
		expect(s.here.people).toEqual([]);
	});
	test('a cursor goes out only after the text it stands in', async () => {
		const server = new Fake();
		const s = await open(server, fresh());
		await saved(s);
		server.tell('here', bob);
		await until(() => server.cursors.length === 1);
		text(s).insert(0, 'new ');
		cursor(s, 4);
		await until(() => server.cursors.length === 2);
		expect((server.cursors[1] as { after: number }).after).toBe(2);
	});
	test('one person in two tabs is one; oneself in another tab is nobody', async () => {
		const server = new Fake();
		const s = await open(server, fresh());
		await saved(s);
		server.tell('who', [bob, { ...bob, n: 8 }, { ...bob, n: 9, user: 'ana' }]);
		expect(s.here.people).toHaveLength(1);
		expect([...s.here.getStates().keys()].sort()).toEqual([7, 8]);
	});
	test('which file somebody is in; opening another one takes the cursor away', async () => {
		const server = new Fake();
		const s = await open(server, fresh());
		await saved(s);
		s.here.open('f1');
		cursor(s, 1);
		server.tell('who', [
			{ ...bob, file: 'f1' },
			{ ...bob, n: 8, file: 'f2' },
			{ ...bob, n: 9, user: 'cy', display: 'Cy', file: 'f1' }
		]);
		expect(s.here.in(new Set(['f1'])).map((p) => p.user)).toEqual(['bob', 'cy']);
		expect(s.here.in(new Set(['f1', 'f2'])).map((p) => p.user)).toEqual(['bob', 'cy']);
		expect(s.here.in(new Set(['f3']))).toEqual([]);
		await until(() => server.cursors.length === 1);
		expect(server.cursors[0]).toMatchObject({ file: 'f1', cursor: { anchor: {} } });
		s.here.open('f2');
		await until(() => server.cursors.length === 2);
		expect(server.cursors[1]).toMatchObject({ file: 'f2', cursor: null });
	});
	const bad = (client: number, clock: number) => ({
		anchor: { item: { client, clock } },
		head: { item: { client, clock } }
	});
	test('another file is told also if there is no cursor in it and an edit is on its way', async () => {
		const server = new Fake();
		const s = await open(server, fresh());
		await saved(s);
		server.tell('here', bob);
		await until(() => server.cursors.length === 1);
		text(s).insert(0, 'x');
		s.here.open('picture');
		await until(() => server.cursors.length === 2);
		expect(server.cursors[1]).toMatchObject({ file: 'picture', cursor: null });
	});
	test('a cursor that makes no sense is left out', async () => {
		const server = new Fake();
		const s = await open(server, fresh());
		await saved(s);
		for (const cursor of ['x', 5, {}, { anchor: 1, head: { type: 'no' } }, bad(-1, 0), bad(5, -1)])
			server.tell('here', { ...bob, cursor });
		expect(s.here.getStates().get(7)!.cursor).toBeNull();
	});
	test('title and main file changed by others: said', async () => {
		const server = new Fake();
		const s = await open(server, fresh());
		await saved(s);
		let told = 0;
		s.onmeta = () => told++;
		server.tell('meta', null);
		expect(told).toBe(1);
	});
	test('nobody is shown while the connection is gone', async () => {
		const server = new Fake();
		const s = await open(server, fresh());
		await saved(s);
		server.tell('who', [bob]);
		server.trouble = () => 'lost';
		server.cut();
		await until(() => s.status === 'offline');
		expect(s.here.people).toEqual([]);
	});
});
