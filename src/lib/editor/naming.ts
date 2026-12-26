// F2: another name for what is at the cursor, everywhere.
import { StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, keymap, showTooltip, type TooltipView } from '@codemirror/view';
import { toast } from 'svelte-sonner';
import type * as Y from 'yjs';
import { placesIn, write } from '../across.ts';
import { count } from '../count.ts';
import type { Compiler } from '../core/client.svelte.ts';
import type { Named, Renamed } from '../core/types.ts';
import type { Workspace } from '../workspace.svelte.ts';
import { el } from './docs.ts';
import { placeOf, spotAt } from './spot.ts';

type Naming = { from: number; to: number; create: (view: EditorView) => TooltipView };
const ask = StateEffect.define<Naming | null>();
const open = StateField.define<Naming | null>({
	create: () => null,
	update(now, tr) {
		if (now && tr.docChanged)
			now = { ...now, from: tr.changes.mapPos(now.from, 1), to: tr.changes.mapPos(now.to, -1) };
		for (const e of tr.effects) if (e.is(ask)) now = e.value;
		return now && now.from < now.to ? now : null;
	},
	provide: (f) => [
		showTooltip.compute([f], (state) => {
			const now = state.field(f);
			return now && { pos: now.from, above: false, create: now.create };
		}),
		EditorView.decorations.compute([f], (state) => {
			const now = state.field(f);
			if (!now) return Decoration.none;
			return Decoration.set(Decoration.mark({ class: 'cm-named' }).range(now.from, now.to));
		})
	]
});

/** Why it can't have that name; empty = it can. */
function why(r: Renamed | null, name: string) {
	if (r === 'invalid') return 'That can’t be a name';
	if (r === 'formula') return 'It is used in a formula, where that can’t be a name';
	if (r && 'taken' in r) return `There is already an “${name}” in ${r.taken.replace(/^\//, '')}`;
	return '';
}

export function naming(ws: Workspace, compiler: Compiler, path: string, text: Y.Text): Extension {
	async function start(view: EditorView) {
		const { head } = view.state.selection.main;
		const spot = spotAt(text, head);
		const at = () => placeOf(ws.sync.doc, spot).from;
		const named = await compiler.steady(() => compiler.named(path, at()));
		if (!view.dom.isConnected || ws.file?.text !== text) return;
		const pos = at();
		const here = named?.places.find((p) => p.path === path && p.from <= pos && pos <= p.to);
		if (!named || !here) return void toast('Nothing to rename here', { id: 'naming' });
		// (kept: with a new function the field would lose what is written in it)
		const create = (view: EditorView) => field(view, named, at);
		view.dispatch({ effects: ask.of({ from: here.from, to: here.to, create }) });
	}

	function field(view: EditorView, { name, places, loose }: Named, at: () => number): TooltipView {
		const input = el('input');
		input.value = name;
		const more = loose
			? `. “${name}:” is also in ${count(loose, 'call')} that can’t be followed, check there`
			: '';
		const plain = `${placesIn(places)}. Enter renames ${places.length > 1 ? 'all' : 'it'}${more}`;
		const says = el('small', '', plain);
		says.setAttribute('role', 'status');
		let over = false;
		let asked = 0;
		const close = () => {
			if (over) return;
			over = true;
			view.dispatch({ effects: ask.of(null) });
		};
		const wanted = () => input.value.trim();
		const look = (to: string) => compiler.steady(() => compiler.rename(path, at(), to));
		input.oninput = async () => {
			const n = ++asked;
			const to = wanted();
			const r = to && to !== name ? await look(to) : null;
			if (n === asked) says.textContent = why(r, to) || plain;
		};
		async function take() {
			const to = wanted();
			if (!to || to === name) return true;
			const n = ++asked;
			const r = await look(to);
			if (n !== asked || over) return false;
			if (!r || typeof r === 'string' || 'taken' in r) {
				says.textContent = why(r, to) || 'That didn’t work. Try again';
				return false;
			}
			const { changes } = r;
			const elsewhere = changes.some((c) => c.path !== path);
			ws.step(() => write(ws.sync.doc, changes), elsewhere ? `${placesIn(changes)} renamed` : '');
			return true;
		}
		input.onkeydown = async (e) => {
			e.stopPropagation();
			if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
			e.preventDefault();
			if (e.key === 'Enter' && !(await take())) return;
			close();
			view.focus();
		};
		input.onblur = () => setTimeout(() => document.activeElement !== input && close(), 50);
		return {
			dom: el('div', 'cm-name', el('label', '', 'New name', input), says),
			mount: () =>
				requestAnimationFrame(() => {
					input.focus();
					input.select();
				})
		};
	}

	return [
		open,
		keymap.of([
			{
				key: 'F2',
				preventDefault: true,
				run(view) {
					if (!view.state.readOnly) void start(view);
					return true;
				}
			}
		])
	];
}
