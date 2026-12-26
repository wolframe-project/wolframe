// The parameters of the call the cursor is in, above the line, while its arguments are typed.
import { Prec, StateEffect, StateField, type Extension } from '@codemirror/state';
import {
	keymap,
	showTooltip,
	ViewPlugin,
	type EditorView,
	type ViewUpdate
} from '@codemirror/view';
import type { Compiler } from '../core/client.svelte.ts';
import type { Signature } from '../core/types.ts';
import { docs, el, signature } from './docs.ts';

const show = StateEffect.define<Signature | null>();

function draw({ doc, active }: Signature): HTMLElement {
	const p = active === null ? null : doc.params?.[active];
	const box = el('div', 'cm-hint', signature(doc, active));
	if (p) {
		const none = () => {};
		// the first lines of what is said about it
		const says = docs(
			{
				...doc,
				name: '',
				params: null,
				returns: [],
				docs: p.docs.slice(0, 1),
				url: null,
				at: null
			},
			'',
			none
		);
		const text = says.querySelector('.cm-doc-text');
		const line = el('div', 'cm-hint-text', ...(text ? [...text.childNodes] : []));
		if (p.types.length) line.append(el('small', '', p.types.join(' | ')));
		if (line.childNodes.length) box.append(line);
	}
	return box;
}

const open = StateField.define<Signature | null>({
	create: () => null,
	update(now, tr) {
		if (now && tr.docChanged) now = { ...now, from: tr.changes.mapPos(now.from) };
		for (const e of tr.effects) if (e.is(show)) now = e.value;
		return now;
	},
	provide: (f) =>
		showTooltip.compute([f, 'selection'], (state) => {
			const now = state.field(f);
			if (!now) return null;
			// a call over many lines: above the one that is written
			const line = state.doc.lineAt(state.selection.main.head);
			return {
				pos: Math.min(Math.max(now.from, line.from), line.to),
				above: true,
				create: () => ({ dom: draw(now) })
			};
		})
});

export function hints(compiler: Compiler, path: string): Extension {
	let asked = 0;
	const close = (view: EditorView) => {
		asked++;
		if (!view.state.field(open)) return false;
		view.dispatch({ effects: show.of(null) });
		return true;
	};
	async function ask(view: EditorView) {
		const n = ++asked;
		const now = await compiler.steady(() =>
			compiler.signature(path, view.state.selection.main.head)
		);
		if (n !== asked || (!now && !view.state.field(open))) return;
		view.dispatch({ effects: show.of(now) });
	}
	const plugin = ViewPlugin.fromClass(
		class {
			update(u: ViewUpdate) {
				if (u.view.state.readOnly) return;
				let typed = false;
				if (u.docChanged && u.transactions.some((tr) => tr.isUserEvent('input.type')))
					u.changes.iterChanges((_a, _b, _c, _d, text) => {
						typed ||= /[(,]/.test(text.toString());
					});
				if (typed || (u.state.field(open) && (u.docChanged || u.selectionSet))) void ask(u.view);
			}
			destroy() {
				asked = -1e9;
			}
		}
	);
	return [
		open,
		plugin,
		Prec.high(
			keymap.of([
				{ key: 'Mod-Shift-Space', run: (view) => (void ask(view), true) },
				{ key: 'Escape', run: close }
			])
		)
	];
}
