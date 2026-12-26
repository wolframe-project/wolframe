// The others who have the document open. Has what `yCollab` wants from an "awareness"; what travels is
// decided here and in `sync.ts`: names come from the server, and nothing is sent to nobody.
import { createSubscriber } from 'svelte/reactivity';
import * as Y from 'yjs';
import type { Tab } from './server/here.ts';

type Cursor = { anchor: Y.RelativePosition; head: Y.RelativePosition };
type State = { user?: { name: string; color: string; colorLight: string }; cursor: Cursor | null };
type Change = { added: number[]; updated: number[]; removed: number[] };
export type Someone = { user: string; display: string; color: number };

/** Somebody else's browser made it: it has to be read before it is used. */
function read(c: unknown, doc: Y.Doc): Cursor | null {
	const one = (p: unknown) => {
		const { tname, item, type } = p as { tname?: unknown; item?: unknown; type?: unknown };
		const id = (x: unknown) =>
			[(x as Y.ID).client, (x as Y.ID).clock].every((n) => Number.isSafeInteger(n) && n >= 0);
		if (![item, type].every((x) => x === undefined || x === null || id(x))) throw new Error();
		if (typeof tname === 'string' || !(item ?? type)) throw new Error(); // ours never are
		const at = Y.createRelativePositionFromJSON(p);
		Y.createAbsolutePositionFromRelativePosition(at, doc); // throws here instead of in the editor
		return at;
	};
	try {
		const { anchor, head } = c as { anchor: unknown; head: unknown };
		return { anchor: one(anchor), head: one(head) };
	} catch {
		return null;
	}
}

export class Here {
	#tabs = new Map<number, Tab>();
	#states = new Map<number, State>();
	#mine: State = { cursor: null };
	/** The id of the file that is open here. */
	file = '';
	#listeners = new Set<(change: Change) => void>();
	#update = () => {};
	#subscribe = createSubscriber((update) => {
		this.#update = update;
		return () => (this.#update = () => {});
	});

	constructor(
		readonly doc: Y.Doc,
		private readonly me: string,
		/** The own cursor moved. */
		private readonly moved: () => void
	) {}

	/** This file is open now; its editor says where the cursor is. */
	open(file: string) {
		if (file === this.file) return;
		this.file = file;
		this.#mine = { cursor: null };
		this.moved();
	}

	/** Everybody else, each once. */
	get people(): Someone[] {
		this.#subscribe();
		return this.#each([...this.#tabs.values()]);
	}
	/** Who has one of these files open. */
	in(files: Set<string>): Someone[] {
		this.#subscribe();
		return this.#each([...this.#tabs.values()].filter((t) => t.file && files.has(t.file)));
	}
	#each(tabs: Tab[]): Someone[] {
		const by = new Map(tabs.map((t) => [t.user, t]));
		return [...by.values()].map(({ user, display, color }) => ({ user, display, color }));
	}
	/** Where the others are in a text. */
	at(text: Y.Text): { display: string; color: number; pos: number }[] {
		this.#subscribe();
		return [...this.#tabs.values()].flatMap(({ n, display, color }) => {
			const head = this.#states.get(n)?.cursor?.head;
			const at = head && Y.createAbsolutePositionFromRelativePosition(head, this.doc);
			return at && at.type === text ? [{ display, color, pos: at.index }] : [];
		});
	}
	get alone() {
		return !this.#tabs.size;
	}
	get cursor() {
		return this.#mine.cursor;
	}

	// ---- what the server says ----

	reset(all: Tab[]) {
		const removed = [...this.#tabs.keys()].filter((n) => !all.some((t) => t.n === n));
		for (const n of removed) this.#drop(n);
		this.#say({ added: [], updated: all.flatMap((t) => (this.#put(t) ? [t.n] : [])), removed });
	}
	set(t: Tab) {
		if (this.#put(t)) this.#say({ added: [], updated: [t.n], removed: [] });
	}
	remove(n: number) {
		if (!this.#tabs.has(n)) return;
		this.#drop(n);
		this.#say({ added: [], updated: [], removed: [n] });
	}
	#put(t: Tab): boolean {
		if (t.user === this.me) return false;
		// The editor draws a cursor anew only if its colour is another one, and drawing it anew is what
		// shows the name again for a moment. Both mean the same colour.
		const again = this.#states.get(t.n)?.user?.color.endsWith(',)') ? '' : ',';
		const color = `var(--person-${t.color}${again})`;
		this.#tabs.set(t.n, t);
		this.#states.set(t.n, {
			user: {
				name: t.display,
				color,
				colorLight: `color-mix(in srgb, ${color} 22%, transparent)`
			},
			cursor: read(t.cursor, this.doc)
		});
		return true;
	}
	#drop(n: number) {
		this.#tabs.delete(n);
		this.#states.delete(n);
	}
	#say(change: Change) {
		if (!change.updated.length && !change.removed.length) return;
		for (const fn of [...this.#listeners]) fn(change);
		this.#update();
	}

	// ---- for yCollab ----

	getStates = () => this.#states;
	getLocalState = () => this.#mine;
	setLocalStateField(field: string, value: unknown) {
		if (field !== 'cursor') return;
		this.#mine = { cursor: value as Cursor | null };
		this.moved();
	}
	on(_: 'change', fn: (change: Change) => void) {
		this.#listeners.add(fn);
	}
	off(_: 'change', fn: (change: Change) => void) {
		this.#listeners.delete(fn);
	}
}
