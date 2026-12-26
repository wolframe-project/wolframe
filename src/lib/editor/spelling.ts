// Words that are spelt wrong: marked after a pause, with suggestions at a right click.
import type { Extension } from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import type { Compiler } from '../core/client.svelte.ts';
import { marks, ranges } from './marks.ts';

const wrong = marks();
/** After the last letter: looking is quick, but it must not get in the way of typing. */
const PAUSE = 400;

const looking = (compiler: Compiler, path: string, on: () => boolean) =>
	ViewPlugin.fromClass(
		class {
			timer: ReturnType<typeof setTimeout> | undefined;
			asked = 0;
			/** The word at the cursor is being written. */
			writing = false;
			constructor(readonly view: EditorView) {
				this.later();
			}
			update(u: ViewUpdate) {
				if (u.docChanged && u.transactions.some((tr) => tr.isUserEvent('input')))
					this.writing = true;
				else if (u.selectionSet && this.writing) this.writing = false;
				else if (!u.docChanged && !u.viewportChanged) return;
				this.later();
			}
			later(pause = PAUSE) {
				clearTimeout(this.timer);
				this.timer = setTimeout(() => this.look(), pause);
			}
			async look() {
				clearTimeout(this.timer);
				const n = ++this.asked;
				const { from, to } = this.view.viewport;
				const all = on() ? await compiler.misspelt(path, from, to) : [];
				if (n !== this.asked) return;
				if (!all) return this.later(compiler.failure ? 3000 : PAUSE); // the text has changed since
				const { state } = this.view;
				const { head } = state.selection.main;
				const show = all
					.filter(([from, to]) => !this.writing || head <= from || head > to)
					.map(([from, to]) => ({ from, to, class: 'cm-misspelt' }));
				if (!show.length && !state.field(wrong.field).size) return;
				this.view.dispatch({
					effects: wrong.set.of(ranges(state.doc.length, show, false))
				});
			}
			destroy() {
				this.asked = -1;
				clearTimeout(this.timer);
			}
		}
	);

/** The marked word at a place. */
function wordAt(view: EditorView, pos: number) {
	let found: { from: number; to: number } | null = null;
	view.state.field(wrong.field).between(pos, pos, (from, to) => {
		found = { from, to };
	});
	return found as { from: number; to: number } | null;
}

export type Misspelt = { from: number; to: number; x: number; y: number };

export function spelling(
	compiler: Compiler,
	path: string,
	on: () => boolean,
	/** A right click on a marked word. */
	ask: (word: Misspelt) => void
): { extension: Extension; again: (view: EditorView) => void } {
	const plugin = looking(compiler, path, on);
	return {
		extension: [
			wrong.field,
			plugin,
			EditorView.domEventHandlers({
				contextmenu(e, view) {
					if (view.state.readOnly || e.shiftKey) return false;
					// (the key for the menu has no place)
					const mouse = e.button === 2 || e.ctrlKey;
					const pos = mouse
						? view.posAtCoords({ x: e.clientX, y: e.clientY })
						: view.state.selection.main.head;
					const word = pos === null ? null : wordAt(view, pos);
					const end = word && view.coordsAtPos(word.from, 1);
					if (!word || !end) return false;
					e.preventDefault();
					ask({ ...word, x: end.left, y: end.bottom });
					return true;
				}
			})
		],
		/** The words of the document or the dictionaries have changed. */
		again: (view) => void view.plugin(plugin)?.look()
	};
}
