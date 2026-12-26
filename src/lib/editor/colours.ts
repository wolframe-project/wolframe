// A small square before every colour in the code; a click on it chooses another one.
import { StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type ViewUpdate } from '@codemirror/view';
import type { Compiler } from '../core/client.svelte.ts';
import type { Colour } from '../core/types.ts';
import { el } from './docs.ts';
import { marks } from './marks.ts';

const squares = marks();
/** Where the one is that is being chosen. */
export const choosing = StateEffect.define<number | null>();
const chosen = StateField.define<number | null>({
	create: () => null,
	update(now, tr) {
		if (now !== null) now = tr.changes.mapPos(now, -1);
		for (const e of tr.effects) if (e.is(choosing)) now = e.value;
		return now;
	}
});
/** After the last letter, as for spelling. */
const PAUSE = 300;

class Square extends WidgetType {
	constructor(
		readonly hex: string,
		readonly on: boolean,
		readonly fixed: boolean
	) {
		super();
	}
	eq(o: Square) {
		return o.hex === this.hex && o.on === this.on && o.fixed === this.fixed;
	}
	toDOM() {
		const dom = el('span', `cm-colour${this.on ? ' cm-colour-on' : ''}`);
		dom.style.backgroundColor = this.hex;
		dom.ariaHidden = 'true';
		if (!this.fixed) {
			dom.title = 'Choose another colour';
			dom.style.cursor = 'pointer';
		}
		return dom;
	}
	ignoreEvent() {
		return false;
	}
}

const looking = (compiler: Compiler, path: string) =>
	ViewPlugin.fromClass(
		class {
			timer: ReturnType<typeof setTimeout> | undefined;
			asked = 0;
			constructor(readonly view: EditorView) {
				this.later(0);
			}
			update(u: ViewUpdate) {
				const now = u.transactions.some(
					(tr) => tr.isUserEvent('input.colour') || tr.effects.some((e) => e.is(choosing))
				);
				if (now) this.later(0);
				else if (u.docChanged || u.viewportChanged) this.later();
			}
			later(pause = PAUSE) {
				clearTimeout(this.timer);
				this.timer = setTimeout(() => this.look(), pause);
			}
			async look() {
				const n = ++this.asked;
				const { from, to } = this.view.viewport;
				const all = await compiler.colours(path, from, to);
				if (n !== this.asked) return;
				if (!all) return this.later(compiler.failure ? 3000 : PAUSE);
				const { state } = this.view;
				if (!all.length && !state.field(squares.field).size) return;
				const open = state.field(chosen);
				const show = all.map((c) =>
					Decoration.widget({
						widget: new Square(c.hex, c.from === open, state.readOnly),
						side: -1
					}).range(c.from)
				);
				this.view.dispatch({ effects: squares.set.of(Decoration.set(show, true)) });
			}
			destroy() {
				this.asked = -1;
				clearTimeout(this.timer);
			}
		}
	);

export type Picked = Colour & { x: number; y: number };
export const colouring = (
	compiler: Compiler,
	path: string,
	pick: (colour: Picked) => void
): Extension => [
	squares.field,
	chosen,
	looking(compiler, path),
	EditorView.domEventHandlers({
		mousedown(e, view) {
			const square = (e.target as Element).closest?.('.cm-colour');
			if (!square || e.button !== 0) return false;
			e.preventDefault();
			if (view.state.readOnly) return true;
			const box = square.getBoundingClientRect();
			const pos = view.posAtDOM(square);
			void compiler.colours(path, pos, pos).then((all) => {
				const colour = all?.find((c) => c.from === pos);
				if (colour) pick({ ...colour, x: box.left, y: box.bottom });
			});
			return true;
		}
	})
];
