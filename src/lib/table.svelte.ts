// The table window's table: what is written in a cell goes into the text at once, and what anybody
// changes in the text shows up in the window. Cells are found again by their place in the shared
// text, never by their number: rows may come and go while somebody writes.
import { toast } from 'svelte-sonner';
import * as Y from 'yjs';
import type { Compiler } from './core/client.svelte.ts';
import type { Cell, Change, Edited, No, Table, TableOp } from './core/types.ts';
import { merge } from './edits.ts';
import type { FileEntry } from './project.ts';
import type { Workspace } from './workspace.svelte.ts';

/** Why something can't be done. */
export const WHY: Record<No, string> = {
	code: 'Its cells are made by code',
	error: 'There is an error in it',
	placed: 'Its cells say themselves where they are',
	merged: 'Merged cells are in the way',
	header: 'The header is in the way',
	last: 'It is the last one',
	other: 'That can only be done in the text'
};

export type Point = { x: number; y: number };
export type Box = Point & { w: number; h: number };
/** A cell in the shared text: letters of it, at best its bracket. As long as one of them is there, it
 *  is the same cell. */
type Mark = Y.RelativePosition[];
type Delta = { retain?: number; insert?: unknown; delete?: number }[];
/** What was written in a cell and isn't in the document, or not like that. */
export type Draft = Point & {
	id: number;
	mark: Mark | null;
	/** What the document had. */
	base: string;
	text: string;
	/** Sent already: it is in the document, or can't be. */
	tried: string | null;
	/** Why it can't be yet. */
	half: string | null;
};
export type Lane = () => number | null;
/** Where everything is after a change of our own. */
type After = { at?: Point; to?: Point; map?: (p: Point) => Point | null };
type Made = After & { op: TableOp };

/** Spaces around a cell's text aren't part of it. (A backslash and a space is a line break.) */
const bare = (text: string) => {
	const t = text.trim();
	return t.endsWith('\\') && /\\\s+$/.test(text) ? `${t} ` : t;
};
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
const shift = (i: number, at: number, to: number) =>
	i === at ? to : i > at && i <= to ? i - 1 : i < at && i >= to ? i + 1 : i;

/** The letter is still there, or there again. */
function alive(doc: Y.Doc, p: Y.RelativePosition): boolean {
	let id = p.item;
	while (id) {
		if (Y.getState(doc.store, id.client) <= id.clock) return false;
		const s = Y.getItem(doc.store, id);
		if (!(s instanceof Y.Item)) return false;
		if (!s.redone) return !s.deleted;
		id = Y.createID(s.redone.client, s.redone.clock + id.clock - s.id.clock);
	}
	return true;
}

export class TableEditing {
	table = $state.raw<Table>() as Table;
	/** The cell that is written in, and the other corner of what is selected. */
	at = $state.raw<Point>({ x: 0, y: 0 });
	to = $state.raw<Point>({ x: 0, y: 0 });
	drafts = $state.raw<Draft[]>([]);
	/** It can't be read just now: somebody is changing it in the text. */
	trouble = $state.raw<No | null>(null);
	/** The cell one was in is gone: until another is chosen, letters go nowhere. */
	away = $state(false);
	/** Its line in the file. */
	line = $state(0);
	/** Where the cursor of the cell should go; a new object each time. */
	caret = $state.raw<{ to: 'start' | 'end' | number }>({ to: 'end' });

	readonly text: Y.Text;
	readonly #path: () => string;
	/** The first letter of the call. */
	readonly #start: Y.RelativePosition;
	#marks: { at: Mark | null; to: Mark | null } = { at: null, to: null };
	/** The version of the text `table` belongs to. */
	#read = -1;
	/** What has changed in the text since. */
	#since: Delta[] = [];
	/** The version after one's own undo: then nobody has to be told what is gone. */
	#undone = -1;
	#after: (After & { version: number }) | null = null;
	#queue: Promise<unknown> = Promise.resolve();
	#writing = false;
	#own = false;
	#ids = 0;
	#again: ReturnType<typeof setTimeout> | undefined;
	#closed = false;
	#asked = false;

	constructor(
		readonly ws: Workspace,
		readonly compiler: Compiler,
		file: FileEntry,
		table: Table,
		/** In this cell first. */
		pos: number
	) {
		this.text = file.text!;
		this.#path = () => '/' + (ws.files.find((f) => f.id === file.id)?.path ?? file.path);
		this.#start = Y.createRelativePositionFromTypeIndex(this.text, table.from);
		const first =
			table.cells.find((c) => c.at && c.at[0] <= pos && pos <= c.at[1]) ??
			// (before its bracket)
			table.cells.find((c) => c.at && c.at[0] >= pos) ??
			table.cells[0];
		if (first) this.at = this.to = { x: first.x, y: first.y };
		if (first?.at && pos >= first.at[0] && pos <= first.at[1])
			this.caret = { to: pos - first.at[0] };
		this.#adopt(table, compiler.version);
		this.text.observe(this.#changed);
	}
	get #doc() {
		return this.ws.sync.doc;
	}
	get #undo() {
		return this.ws.undoOf(this.text, this.ws.files.find((f) => f.text === this.text)?.id ?? '');
	}
	#from() {
		return Y.createAbsolutePositionFromRelativePosition(this.#start, this.#doc)?.index ?? 0;
	}

	// ---- what is there ----

	/** The cell that covers a place. */
	cellAt = (p: Point, table = this.table): Cell | undefined =>
		table.cells.find(
			(c) => c.x <= p.x && p.x < c.x + c.colspan && c.y <= p.y && p.y < c.y + c.rowspan
		);
	readonly cell = $derived.by(() => this.table && this.cellAt(this.at));
	draftOf = (c: Point) => this.drafts.find((d) => same(d, c));
	/** What is selected, with all of each merged cell. */
	readonly box = $derived.by((): Box => {
		const b = {
			x: Math.min(this.at.x, this.to.x),
			y: Math.min(this.at.y, this.to.y),
			r: Math.max(this.at.x, this.to.x) + 1,
			b: Math.max(this.at.y, this.to.y) + 1
		};
		for (let grown = true; grown;) {
			grown = false;
			for (const c of this.table?.cells ?? []) {
				const [r, d] = [c.x + c.colspan, c.y + c.rowspan];
				if (c.x >= b.r || r <= b.x || c.y >= b.b || d <= b.y) continue;
				if (c.x >= b.x && r <= b.r && c.y >= b.y && d <= b.b) continue;
				b.x = Math.min(b.x, c.x);
				b.y = Math.min(b.y, c.y);
				b.r = Math.max(b.r, r);
				b.b = Math.max(b.b, d);
				grown = true;
			}
		}
		return { x: b.x, y: b.y, w: b.r - b.x, h: b.b - b.y };
	});
	readonly inBox = $derived.by(() => {
		const { x, y, w, h } = this.box;
		return (this.table?.cells ?? []).filter(
			(c) => c.x >= x && c.x < x + w && c.y >= y && c.y < y + h
		);
	});
	readonly several = $derived(this.inBox.length > 1);

	// ---- keeping up with the text ----

	#changed = (e: Y.YTextEvent) => {
		this.#since.push(e.changes.delta as Delta);
		if (this.#own || this.#closed) return;
		this.#soon();
	};
	#soon() {
		if (this.#asked) return;
		this.#asked = true;
		void this.#run(async () => {
			this.#asked = false;
			if (await this.#fresh()) this.#write();
		});
	}
	/** One after the other. */
	#run<T>(what: () => Promise<T>): Promise<T | null> {
		const done = this.#queue.then(() => (this.#closed ? null : what()));
		this.#queue = done.catch((e) => console.error(e));
		return done;
	}
	/** The table as it is now; null: it can't be read. */
	async #fresh(): Promise<Table | null> {
		while (!this.#closed) {
			const { version } = this.compiler;
			if (this.#read === version && !this.trouble) return this.table;
			if (!alive(this.#doc, this.#start)) {
				toast('The table isn’t in the text any more');
				if (this.ws.table === this) this.ws.closeTable();
				break;
			}
			const from = this.#from();
			const r = await this.compiler.table(this.#path(), from);
			if (version !== this.compiler.version) continue;
			if (r && 'table' in r && r.table.from === from) {
				this.trouble = null;
				this.#adopt(r.table, version);
				return r.table;
			}
			this.trouble = r && 'no' in r ? r.no : 'error';
			clearTimeout(this.#again);
			this.#again = setTimeout(() => this.#soon(), 1000);
			return null;
		}
		return null;
	}

	/** Where a letter of the table that was read is by now; null: it is gone. */
	#now(i: number): number | null {
		for (const delta of this.#since) {
			let at = 0;
			for (const { retain, insert, delete: gone } of delta) {
				if (retain !== undefined) at += retain;
				if (at > i) break;
				if (typeof insert === 'string') {
					at += insert.length;
					i += insert.length;
				} else if (gone !== undefined) {
					if (i < at + gone) return null;
					i -= gone;
				}
			}
		}
		return i;
	}
	#mark(p: Point): Mark | null {
		const c = this.cellAt(p);
		if (!c?.at) return null;
		const [from, to] = c.at;
		const letters = c.code ? [from, to - 1] : [from - 1, from, to];
		return letters.flatMap((i) => {
			const now = this.#now(i);
			return now === null ? [] : Y.createRelativePositionFromTypeIndex(this.text, now, 0);
		});
	}
	/** Where the cell is by now; null: it isn't there any more. */
	#find(mark: Mark | null, table: Table): Point | null {
		if (!mark) return null;
		const p = mark.find((p) => alive(this.#doc, p));
		if (!p) return null;
		const at = Y.createAbsolutePositionFromRelativePosition(p, this.#doc)?.index ?? -1;
		const c = table.cells.find((c) => c.all && c.all[0] <= at && at < c.all[1]);
		return c ? { x: c.x, y: c.y } : null;
	}
	/** Somebody has moved its row or column: it is the only one with this text, before and now. */
	#moved(text: string | undefined, table: Table): Point | null {
		if (!text || !table.cells.length) return null;
		const [now, old] = [table, this.table].map((t) => t.cells.filter((c) => c.text === text));
		return now.length === 1 && old.length === 1 ? { x: now[0].x, y: now[0].y } : null;
	}
	#adopt(table: Table, version: number) {
		// (nothing of anybody else since our change: then it says best where everything is)
		const after = this.#after?.version === version ? this.#after : null;
		this.#after = null;
		this.#read = version;
		const inside = (p: Point): Point => {
			const c = this.cellAt(
				{ x: Math.min(p.x, table.columns.length - 1), y: Math.min(p.y, table.rows - 1) },
				table
			);
			return c ? { x: c.x, y: c.y } : { x: 0, y: 0 };
		};
		const single = same(this.at, this.to);
		const mark = after ? null : this.#marks.at;
		const found =
			mark && (this.#find(mark, table) ?? this.#moved(this.cellAt(this.at)?.text, table));
		if (mark && !found && !this.away && this.#undone !== version) {
			this.away = true;
			if (!this.draftOf(this.at)) this.#lost(this.cellAt(this.at)?.text ?? '');
		} else if (after?.at) {
			// (and the cursor goes there, from the button that was pressed)
			this.away = false;
			this.caret = { to: 'end' };
		}
		const at = inside(after ? (after.at ?? this.at) : (found ?? this.at));
		const to = after
			? (after.to ?? after.at ?? this.to)
			: (this.#find(this.#marks.to, table) ?? this.to);

		const drafts = this.drafts.flatMap((d): Draft[] => {
			const p = after
				? after.map
					? after.map(d)
					: d
				: d.mark
					? (this.#find(d.mark, table) ?? this.#moved(d.base, table))
					: d;
			const c = p && this.cellAt(p, table);
			if (!c) {
				this.#lost(d.text);
				return [];
			}
			let { text, base, tried } = d;
			if (c.text !== base) {
				text = merge(base, text, c.text);
				base = c.text;
				tried = null;
			}
			// (what is only a space more is still being written)
			const done = bare(text) === c.text && (text === c.text || !same(c, at));
			return done ? [] : [{ ...d, x: c.x, y: c.y, text, base, tried }];
		});
		this.table = table;
		this.#since = [];
		this.at = at;
		this.to = single && !after?.to ? at : inside(to);
		this.line = this.text.toString().slice(0, table.from).split('\n').length;
		this.#marks = { at: this.#mark(this.at), to: this.#mark(this.to) };
		this.drafts = drafts.map((d) => ({ ...d, mark: this.#mark(d) }));
	}
	#lost(text: string) {
		if (!text.trim()) return void toast('The cell you were in isn’t there any more');
		toast(
			`The cell with “${text.length > 40 ? `${text.slice(0, 40)}…` : text}” isn’t there any more`,
			{
				duration: 30_000,
				action: { label: 'Copy its text', onClick: () => void navigator.clipboard.writeText(text) }
			}
		);
	}

	/** Puts it into the text, just as the compiler says: compared again, a new row could get the
	 *  brackets of the one somebody writes in. */
	#put(all: Change[], after: After = {}) {
		const view = this.ws.view!;
		const changes = all.map(({ from, to, text }) => ({ from, to, insert: text }));
		this.#own = true;
		try {
			if (this.ws.file?.text === this.text && view.state.doc.toString() === this.text.toString())
				view.dispatch({ changes, userEvent: 'input.table' });
			// (another file was opened: this was still on its way)
			else
				this.#doc.transact(() => {
					for (const e of changes.reverse()) {
						this.text.delete(e.from, e.to - e.from);
						this.text.insert(e.from, e.insert);
					}
				});
		} finally {
			this.#own = false;
		}
		this.#after = { ...after, version: this.compiler.version };
	}
	/** The answer for the table as it is now. */
	async #ask(make: (t: Table) => Made | null): Promise<{ r: Edited; made: Made } | null> {
		for (;;) {
			const table = await this.#fresh();
			const made = table && make(table);
			if (!made || this.#closed) return null;
			const { version } = this.compiler;
			if (version !== this.#read) continue;
			const r = await this.compiler.tableEdit(this.#path(), table.from, made.op);
			if (version !== this.compiler.version) continue;
			return r && !this.ws.readOnly && !this.#closed ? { r, made } : null;
		}
	}

	// ---- writing ----

	/** This is in the cell now. */
	type(text: string) {
		const c = this.cell;
		if (!c || this.away) return;
		const old = this.draftOf(c);
		const draft: Draft = {
			id: old?.id ?? ++this.#ids,
			x: c.x,
			y: c.y,
			mark: this.#marks.at,
			base: old?.base ?? c.text,
			tried: old?.tried ?? null,
			half: old?.half ?? null,
			text
		};
		this.drafts = [...this.drafts.filter((d) => d !== old), draft];
		this.#write();
	}
	#write() {
		if (this.#writing) return;
		this.#writing = true;
		void this.#run(async () => {
			try {
				await this.#writeAll();
			} finally {
				this.#writing = false;
			}
		});
	}
	async #writeAll() {
		const open = (d: Draft) => bare(d.text) !== d.tried;
		for (;;) {
			const id = this.drafts.find(open)?.id;
			if (id === undefined) return;
			const now = () => this.drafts.find((d) => d.id === id);
			let sent = '';
			const done = await this.#ask(() => {
				const d = now();
				if (!d || !open(d)) return null;
				sent = bare(d.text);
				return { op: { do: 'write', cells: [[d.x, d.y, sent]] } };
			});
			if (!done) {
				const d = now();
				if (d && open(d)) return; // it can't be read, and comes again
				continue;
			}
			const { r } = done;
			const change = (to: Partial<Draft>) =>
				(this.drafts = this.drafts.map((d) => (d.id === id ? { ...d, ...to } : d)));
			if ('changes' in r) {
				change({ base: sent, tried: sent, half: null });
				this.#put(r.changes);
				await this.#fresh();
			} else change({ tried: sent, half: 'half' in r ? halfOf(r.half) : WHY[r.no] });
		}
	}

	// ---- everything else ----

	/** One change, as one step; `make` is asked about the table as it is by then. The reason if it
	 *  can't be done. */
	do(make: (t: Table, box: Box) => Made | null): Promise<string | null> {
		return this.#run(async () => {
			const done = await this.#ask((t) => make(t, this.box));
			if (!done) return null;
			const { r, made } = done;
			if ('no' in r) return WHY[r.no];
			if ('half' in r) return halfOf(r.half);
			this.#undo.stopCapturing();
			this.#put(r.changes, made);
			this.#undo.stopCapturing();
			await this.#fresh();
			return null;
		});
	}
	#say = async (done: Promise<string | null>) => {
		const why = await done;
		if (why) toast(why, { id: 'table' });
	};

	/** A row or column, wherever it is by the time something is done with it; null: it is gone. */
	lane(way: 'x' | 'y', i: number): Lane {
		const c = this.table.cells.find((c) => c[way] === i && c.at);
		const mark = c ? this.#mark(c) : null;
		return () => (mark ? (this.#find(mark, this.table)?.[way] ?? null) : i);
	}
	addRow = (lane: Lane, after: boolean) =>
		this.#say(
			this.do(() => {
				const y = lane();
				if (y === null) return null;
				const now = y + +after;
				return {
					op: { do: 'addRow', at: y, after },
					at: { x: this.at.x, y: now },
					map: (p) => (p.y >= now ? { x: p.x, y: p.y + 1 } : p)
				};
			})
		);
	addColumn = (lane: Lane, after: boolean) =>
		this.#say(
			this.do(() => {
				const x = lane();
				if (x === null) return null;
				const now = x + +after;
				return {
					op: { do: 'addColumn', at: x, after },
					at: { x: now, y: this.at.y },
					map: (p) => (p.x >= now ? { x: p.x + 1, y: p.y } : p)
				};
			})
		);
	/** A merged cell stays when one of its rows goes. */
	#long = (p: Point, way: 'rowspan' | 'colspan') => (this.cellAt(p)?.[way] ?? 1) > 1;
	removeRow = (lane: Lane) =>
		this.#say(
			this.do(() => {
				const y = lane();
				if (y === null) return null;
				return {
					op: { do: 'removeRow', at: y },
					at: { x: this.at.x, y },
					map: (p) =>
						p.y > y ? { x: p.x, y: p.y - 1 } : p.y < y || this.#long(p, 'rowspan') ? p : null
				};
			})
		);
	removeColumn = (lane: Lane) =>
		this.#say(
			this.do(() => {
				const x = lane();
				if (x === null) return null;
				return {
					op: { do: 'removeColumn', at: x },
					at: { x, y: this.at.y },
					map: (p) =>
						p.x > x ? { x: p.x - 1, y: p.y } : p.x < x || this.#long(p, 'colspan') ? p : null
				};
			})
		);
	/** To where the other one is. */
	move = (way: 'x' | 'y', lane: Lane, other: Lane) =>
		this.#say(
			this.do((t) => {
				const [at, to] = [lane(), other()];
				if (at === null || to === null || at === to) return null;
				const rows = way === 'y';
				return {
					op: { do: rows ? 'moveRow' : 'moveColumn', at, to },
					at: rows ? { x: 0, y: to } : { x: to, y: 0 },
					to: rows ? { x: t.columns.length - 1, y: to } : { x: to, y: t.rows - 1 },
					map: (p) => ({ ...p, [way]: shift(p[way], at, to) })
				};
			})
		);
	merge() {
		if (this.#halfIn()) return;
		void this.#say(
			this.do((_, b) => ({
				op: { do: 'merge', ...b },
				at: { x: b.x, y: b.y },
				map: (p) => p
			}))
		);
	}
	split = () => this.#say(this.do(() => ({ op: { do: 'split', ...this.at }, at: this.at })));
	header = (on: boolean) => this.#say(this.do(() => ({ op: { do: 'header', on } })));
	align = (to: 'left' | 'center' | 'right') =>
		this.#say(
			this.do((_, { x, w }) => ({
				op: { do: 'align', columns: Array.from({ length: w }, (_, i) => x + i), to }
			}))
		);
	width = (lane: Lane, to: string) =>
		this.do(() => {
			const column = lane();
			return column === null ? null : { op: { do: 'width', column, to } };
		});
	/** Empties what is selected. */
	clear() {
		const all = this.inBox;
		this.drafts = this.drafts.filter((d) => !all.some((c) => same(c, d)));
		void this.#say(
			this.do(() => ({
				op: { do: 'write', cells: this.inBox.filter((c) => c.at).map((c) => [c.x, c.y, '']) }
			}))
		);
	}
	/** From the first selected cell on; the table grows if it has to. */
	paste(rows: string[][]) {
		const [w, h] = [Math.max(...rows.map((r) => r.length)), rows.length];
		void this.#say(
			this.do((_, { x, y }) => {
				const over = (p: Point) => p.x >= x && p.x < x + w && p.y >= y && p.y < y + h;
				return {
					op: { do: 'paste', x, y, rows },
					at: { x, y },
					to: { x: x + w - 1, y: y + h - 1 },
					map: (p) => (over(p) ? null : p)
				};
			})
		);
	}
	/** What is selected, as Typst. */
	copy(): string {
		const { x, y, w, h } = this.box;
		const rows = Array.from({ length: h }, (_, j) =>
			Array.from({ length: w }, (_, i) => {
				const c = this.inBox.find((c) => c.x === x + i && c.y === y + j);
				if (!c) return '[]';
				const plain = !c.code || c.text.startsWith('$') || !Number.isNaN(+c.text);
				return plain ? `[${c.text}]` : `[#(${c.text})]`;
			}).join(', ')
		);
		return rows.map((r) => `${r},\n`).join('');
	}

	// ---- going around ----

	select(at: Point, to = at, caret: 'start' | 'end' | number = 'end') {
		const from = this.at;
		this.away = false;
		this.at = this.#origin(at);
		this.to = this.#origin(to);
		this.#marks = { at: this.#mark(this.at), to: this.#mark(this.to) };
		this.caret = { to: caret };
		if (same(from, this.at)) return;
		this.#undo.stopCapturing();
		// (what had only spaces more is done)
		this.drafts = this.drafts.filter((d) => {
			const c = this.cellAt(d);
			return same(d, this.at) || !c || bare(d.text) !== c.text;
		});
	}
	#origin(p: Point): Point {
		const c = this.cellAt(p);
		return c ? { x: c.x, y: c.y } : p;
	}
	/** The next cell in this direction; false: there is none. */
	go(dx: number, dy: number, caret: 'start' | 'end' = 'end'): boolean {
		const c = this.cell;
		if (!c) return false;
		const x = dx > 0 ? c.x + c.colspan : dx < 0 ? c.x - 1 : this.at.x;
		const y = dy > 0 ? c.y + c.rowspan : dy < 0 ? c.y - 1 : this.at.y;
		if (!this.cellAt({ x, y })) return false;
		this.select({ x, y }, undefined, caret);
		return true;
	}
	/** Makes the selection larger or smaller. */
	extend(dx: number, dy: number) {
		const c = this.cellAt(this.to);
		if (!c) return;
		const x = dx > 0 ? c.x + c.colspan : dx < 0 ? c.x - 1 : this.to.x;
		const y = dy > 0 ? c.y + c.rowspan : dy < 0 ? c.y - 1 : this.to.y;
		if (this.cellAt({ x, y })) this.select(this.at, { x, y }, this.caret.to);
	}
	/** In reading order. After the last one comes a new row. */
	next(back = false) {
		const all = this.table.cells;
		const i = all.findIndex((c) => same(c, this.at));
		const c = all[i + (back ? -1 : 1)];
		if (c) this.select(c);
		else if (!back && !this.table.shape) {
			const { rows } = this.table;
			void this.#say(
				this.do(() => ({
					op: { do: 'addRow', at: rows - 1, after: true },
					at: { x: 0, y: rows },
					map: (p) => p
				}))
			);
		}
	}
	/** Goes to a cell that isn't complete, if there is one among those selected. */
	#halfIn(): boolean {
		const d = this.drafts.find((d) => d.half && this.inBox.some((c) => same(c, d)));
		if (d) this.select(d);
		return !!d;
	}

	undo(again = false) {
		// what isn't in the document goes first
		const d = this.draftOf(this.at);
		if (d?.half && !again) this.drafts = this.drafts.filter((o) => o !== d);
		else
			void this.#run(async () => {
				if (again) this.#undo.redo();
				else this.#undo.undo();
				this.#undone = this.compiler.version;
			});
	}
	/** Where a place in the active cell is in the text; null while that isn't known. */
	place(caret: number): number | null {
		const c = this.cell;
		if (!c?.at || this.away || this.#read !== this.compiler.version) return null;
		return Math.min(c.at[0] + caret, c.at[1]);
	}
	/** The others see where one is, and the preview goes along. */
	show(caret: number) {
		const pos = this.place(caret);
		if (pos === null) return;
		const p = Y.createRelativePositionFromTypeIndex(this.text, pos);
		const { cursor } = this.ws.sync.here;
		if (cursor && Y.compareRelativePositions(cursor.head, p)) return;
		this.ws.sync.here.setLocalStateField('cursor', { anchor: p, head: p });
		const view = this.ws.view!;
		if (view.state.selection.main.head !== pos) view.dispatch({ selection: { anchor: pos } });
	}

	#unsent = () => this.drafts.filter((d) => bare(d.text) !== d.base);
	/** False: there is a cell that can't go into the document, and it is shown. */
	leave(): boolean {
		const d = this.trouble ? this.#unsent()[0] : this.drafts.find((d) => d.half);
		if (!d || (same(d, this.at) && this.#warned)) return true;
		this.#warned = true;
		this.select(d);
		return false;
	}
	#warned = false;
	/** What is on its way into the text still gets there. */
	close() {
		if (this.#unsent().some((d) => !d.half)) this.#write();
		const end = () => {
			if (this.#closed) return;
			this.#closed = true;
			this.text.unobserve(this.#changed);
			clearTimeout(this.#again);
			this.#undo.stopCapturing();
			const left = this.#unsent();
			if (!left.length) return;
			const why = left.some((d) => d.half)
				? 'it wasn’t complete'
				: 'there was an error in the table';
			toast(`Not in the document, ${why}: “${left[0].text.slice(0, 60)}”`, {
				duration: 30_000,
				action: {
					label: 'Copy it',
					onClick: () => void navigator.clipboard.writeText(left.map((d) => d.text).join('\n\n'))
				}
			});
		};
		void this.#queue.then(end, end);
	}
}

const halfOf = ({ open, message }: { open: string | null; message: string }) =>
	open
		? `“${open}” is still open. This cell goes into the document once it is closed.`
		: `${message ? `${message[0].toUpperCase()}${message.slice(1)}` : 'Something is missing'}. This cell goes into the document once that is solved.`;
