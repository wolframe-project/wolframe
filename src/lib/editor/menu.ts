// A right click in the text: what can be done there.
import { EditorView } from '@codemirror/view';
import type { Diagnostic } from '../core/types.ts';
import { inTable } from './intable.ts';
import { wordAt } from './spelling.ts';
import { problemsAt } from './typst.ts';

export type Clicked = {
	/** Where it was, and where the menu goes. */
	pos: number;
	x: number;
	y: number;
	/** Spelt wrong. */
	word: { from: number; to: number } | null;
	problem: Diagnostic | null;
	/** It looks like one: the compiler knows. */
	table: boolean;
};

/** Where there is nothing of ours to do, and with Shift, the browser's own menu comes. */
export const menu = (ask: (at: Clicked) => void) =>
	EditorView.domEventHandlers({
		contextmenu(e, view) {
			if (view.state.readOnly || e.shiftKey) return false;
			// (the key for the menu has no place)
			const mouse = e.button === 2 || e.ctrlKey;
			const pos = mouse
				? view.posAtCoords({ x: e.clientX, y: e.clientY })
				: view.state.selection.main.head;
			if (pos === null) return false;
			const word = wordAt(view, pos);
			const all = problemsAt(view.state, pos);
			const problem = all.find((p) => p.fixes.length) ?? all[0] ?? null;
			const table = inTable(view.state.doc.toString(), pos);
			if (!word && !problem && !table) return false;
			const at = view.coordsAtPos(word?.from ?? pos, 1);
			if (!at) return false;
			e.preventDefault();
			const place =
				word || !mouse ? { x: at.left, y: at.bottom + 6 } : { x: e.clientX, y: e.clientY };
			ask({ pos, word, problem, table, ...place });
			return true;
		}
	});
