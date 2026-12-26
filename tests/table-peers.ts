// The table window without a browser: two people with a document each, the real compiler, and an
// editor that only takes changes.
import { plugin } from 'bun';
import { mock } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileModule } from 'svelte/compiler';
import * as Y from 'yjs';
import type { Workspace } from '../src/lib/workspace.svelte.ts';
import type { TableEditing } from '../src/lib/table.svelte.ts';

plugin({
	name: 'runes',
	setup(build) {
		build.onLoad({ filter: /table\.svelte\.ts$/ }, ({ path }) => {
			const js = new Bun.Transpiler({ loader: 'ts', target: 'browser' });
			const code = js.transformSync(readFileSync(path, 'utf8'));
			const done = compileModule(code, { generate: 'server', filename: path });
			return { contents: done.js.code, loader: 'js' };
		});
	}
});
export const said: string[] = [];
mock.module('svelte-sonner', () => ({ toast: (text: string) => void said.push(text) }));

const core = join(import.meta.dir, '../core/pkg/');
const { initSync, Core } = await import(`${core}wolframe_core.js`);
initSync({ module: readFileSync(`${core}wolframe_core_bg.wasm`) });
const window = await import('../src/lib/table.svelte.ts');

export const wait = (ms = 0) => new Promise((ok) => setTimeout(ok, ms));

export class Person {
	doc = new Y.Doc();
	core = new Core();
	version = 0;
	/** So long an answer of the compiler takes. */
	delay = 0;
	text: Y.Text;
	undo: Y.UndoManager;
	ws: Workspace;
	t!: TableEditing;
	#answers: Promise<unknown> = Promise.resolve();

	constructor(start: Uint8Array) {
		Y.applyUpdate(this.doc, start);
		this.text = this.doc.getMap('files').get('m') as Y.Text;
		this.undo = new Y.UndoManager(this.text, { trackedOrigins: new Set(['me']) });
		const send = () => this.core.setFile('/main.typ', new TextEncoder().encode(this.now));
		send();
		this.text.observe(() => {
			this.version++;
			send();
		});
		const file = { id: 'm', path: 'main.typ', text: this.text };
		type Edits = { from: number; to: number; insert: string }[];
		const dispatch = ({ changes }: { changes?: Edits }) =>
			this.doc.transact(() => {
				for (const e of changes?.toReversed() ?? []) {
					this.text.delete(e.from, e.to - e.from);
					this.text.insert(e.from, e.insert);
				}
			}, 'me');
		const doc = { toString: () => this.now };
		this.ws = {
			sync: { doc: this.doc, here: { cursor: null, setLocalStateField() {} } },
			file,
			files: [file],
			readOnly: false,
			undoOf: () => this.undo,
			table: null,
			closeTable: () => this.t.close(),
			view: { state: { doc, selection: { main: { head: 0 } } }, dispatch }
		} as unknown as Workspace;
	}
	get now() {
		return this.text.toString();
	}
	/** In order, and nothing for a text that has changed meanwhile, as in `client.svelte.ts`. */
	#ask(answer: unknown) {
		const { version } = this;
		const done = this.#answers.then(async () => {
			await wait(this.delay);
			return version === this.version ? (answer ?? null) : null;
		});
		this.#answers = done;
		return done;
	}
	table = (path: string, pos: number) => this.#ask(this.core.table(path, pos));
	tableEdit = (path: string, pos: number, op: unknown) =>
		this.#ask(this.core.tableEdit(path, pos, op));

	/** Opens the table in the cell with this text. */
	open(cell: string) {
		const pos = this.now.indexOf(cell);
		const { table } = this.core.table('/main.typ', pos);
		const file = this.ws.files[0];
		this.t = new window.TableEditing(this.ws, this as never, file, table, pos);
		return this.t;
	}
	/** What the field shows, and a letter at its end. */
	get field() {
		const { cell } = this.t;
		return cell ? (this.t.draftOf(cell)?.text ?? cell.text) : '';
	}
	key(letters: string) {
		this.t.type(this.field + letters);
	}
}
/** Two who see the same text. */
export function two(text: string): [Person, Person] {
	const doc = new Y.Doc();
	doc.getMap('files').set('m', new Y.Text(text));
	const start = Y.encodeStateAsUpdate(doc);
	said.length = 0;
	return [new Person(start), new Person(start)];
}
/** Both get what the other has written. */
export function meet(a: Person, b: Person) {
	const news = (from: Person, to: Person) =>
		Y.encodeStateAsUpdate(from.doc, Y.encodeStateVector(to.doc));
	const [mine, theirs] = [news(a, b), news(b, a)];
	Y.applyUpdate(b.doc, mine, 'net');
	Y.applyUpdate(a.doc, theirs, 'net');
}
