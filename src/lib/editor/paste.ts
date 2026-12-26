// Pictures, tables and addresses that are pasted or dropped into the text.
import { StateEffect, StateField, type Extension } from '@codemirror/state';
import { dropCursor, EditorView, showTooltip, type TooltipView } from '@codemirror/view';
import { toast } from 'svelte-sonner';
import * as Y from 'yjs';
import { attempt } from '../api.ts';
import type { Compiler } from '../core/client.svelte.ts';
import { cleanPath, rename } from '../project.ts';
import { join, nameOf, parentOf, quoted } from '../tree.ts';
import { addPicture, upload } from '../upload.ts';
import type { Workspace } from '../workspace.svelte.ts';
import { cells, table } from './convert.ts';
import { el } from './docs.ts';

/** The picture that is getting its name, and where its path is in the text. */
type Naming = {
	id: string;
	path: string;
	from: number;
	to: number;
	/** Always the same one, or the field would be made anew while it is written in. */
	create: (view: EditorView) => TooltipView;
};
const ask = StateEffect.define<Naming | null>();

const isPicture = (f: { type: string }) => f.type.startsWith('image/');

/** A place in the shared text: it stays right whatever is written meanwhile, by anybody. */
type Spot = { from: Y.RelativePosition; to: Y.RelativePosition };

export function pasting(
	ws: Workspace,
	compiler: Compiler,
	/** The file, and its text. */
	id: string,
	text: Y.Text,
	/** What is changed next is undone together with the change before. */
	sameStep: () => void
): Extension {
	const file = () => ws.files.find((f) => f.id === id);
	const path = () => file()?.path ?? '';
	const spot = (from: number, to = from): Spot => ({
		// (what is typed on after a paste comes after it)
		from: Y.createRelativePositionFromTypeIndex(text, from, from === to ? -1 : 0),
		to: Y.createRelativePositionFromTypeIndex(text, to, -1)
	});
	const find = ({ from, to }: Spot) => {
		const at = (p: Y.RelativePosition) =>
			Y.createAbsolutePositionFromRelativePosition(p, ws.sync.doc)?.index ?? 0;
		return { from: at(from), to: Math.max(at(from), at(to)) };
	};
	const modeAt = async (at: Spot) =>
		(await compiler.steady(() => compiler.mode('/' + path(), find(at).from))) ?? 'other';
	const shown = (view: EditorView) => view.dom.isConnected && ws.open === id;

	/** Puts it there, also if another file is open by now. Where it is then; null = not possible. */
	function put(view: EditorView, at: Spot, make: (chosen: string) => string) {
		if (!file() || ws.readOnly) return null;
		const { from, to } = find(at);
		const insert = make(text.toString().slice(from, to));
		if (shown(view)) {
			const { ranges, main } = view.state.selection;
			const here = ranges.length > 1 || (main.from === from && main.to === to);
			view.dispatch({
				changes: { from, to, insert },
				selection: here ? { anchor: from + insert.length } : undefined,
				scrollIntoView: here,
				userEvent: 'input.paste'
			});
		} else
			ws.sync.doc.transact(() => {
				text.delete(from, to - from);
				text.insert(from, insert);
			});
		return { from, to: from + insert.length };
	}

	/** Where it ends then. */
	async function picture(
		view: EditorView,
		at: Spot,
		f: File,
		name: string,
		askName: boolean,
		more = ''
	) {
		return attempt(async () => {
			const made = await addPicture(ws, f, name, path());
			const mode = await modeAt(at);
			const start = `${mode === 'code' ? more : '#'}image(`;
			const written = quoted(made.path, path());
			const done = put(view, at, () => `${start}${written})`);
			if (!done) return void toast(`The picture is in the document as ${made.path}`);
			const from = done.from + start.length;
			if (askName) {
				if (shown(view))
					view.dispatch({
						effects: ask.of({
							...made,
							from,
							to: from + written.length,
							create: (view) => field(view, made)
						})
					});
			} else if (shown(view)) view.focus();
			return spot(done.to);
		});
	}

	const naming = StateField.define<Naming | null>({
		create: () => null,
		update(now, tr) {
			if (now && tr.docChanged)
				now = {
					...now,
					from: tr.changes.mapPos(now.from, 1),
					to: tr.changes.mapPos(now.to, -1)
				};
			for (const e of tr.effects) if (e.is(ask)) now = e.value;
			return now && now.from < now.to ? now : null;
		},
		provide: (f) =>
			showTooltip.compute([f], (state) => {
				const now = state.field(f);
				return now && { pos: now.from, above: false, create: now.create };
			})
	});
	function field(view: EditorView, { id, path: old }: { id: string; path: string }) {
		const input = el('input');
		const name = nameOf(old);
		const folder = parentOf(old);
		input.value = name;
		const label = el('label', '', `Name of the picture${folder && `, in ${folder}`}`, input);
		let over = false;
		const close = () => {
			if (over) return;
			over = true;
			view.dispatch({ effects: ask.of(null) });
		};
		function take() {
			const now = view.state.field(naming, false);
			let wanted = input.value.trim();
			if (!now || !wanted || wanted === name) return true;
			// its ending says what kind of picture it is
			const ending = /\.[^.]+$/.exec(name)?.[0] ?? '';
			if (!wanted.toLowerCase().endsWith(ending.toLowerCase())) wanted += ending;
			const to = wanted.includes('/') ? null : cleanPath(join(folder, wanted));
			if (!to) return void toast('That name can’t be used');
			if (ws.files.some((f) => f.path === to || f.path.startsWith(`${to}/`)))
				return void toast(`There is already a ${to}`);
			rename(ws.sync.doc, id, to);
			sameStep();
			view.dispatch({ changes: { from: now.from, to: now.to, insert: quoted(to, path()) } });
			return true;
		}
		input.onkeydown = (e) => {
			e.stopPropagation();
			if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
			e.preventDefault();
			if (e.key === 'Enter' && !take()) return;
			close();
			view.focus();
		};
		input.onblur = () => setTimeout(() => document.activeElement !== input && close(), 50);
		const dom = el(
			'div',
			'cm-name',
			label,
			el('small', '', 'Enter keeps it, Escape leaves it as it is')
		);
		return {
			dom,
			mount() {
				requestAnimationFrame(() => {
					input.focus();
					const dot = name.lastIndexOf('.');
					input.setSelectionRange(0, dot > 0 ? dot : name.length);
				});
			}
		};
	}

	/** A table, or an address over selected text; false = an ordinary paste. */
	function smart(view: EditorView, copied: string, html: string) {
		if (view.state.selection.ranges.length > 1) return false;
		const { from, to } = view.state.selection.main;
		const address = copied.trim();
		const link = !!view.state.sliceDoc(from, to).trim() && /^https?:\/\/\S+$/.test(address);
		const found = link ? null : cells(html);
		if (!link && !found) return false;
		const at = spot(from, to);
		void modeAt(at).then((mode) =>
			put(view, at, (chosen) => {
				if (found && mode !== 'other')
					return (mode === 'code' ? '' : '#') + table(found.rows, found.caption);
				if (link && mode === 'markup' && chosen.trim())
					return `#link("${address.replace(/["\\]/g, '\\$&')}")[${chosen}]`;
				return copied.replace(/\r\n?/g, '\n');
			})
		);
		return true;
	}

	/** Pasted with Shift: as plain text. */
	let plain = false;
	let tip: HTMLElement | null = null;
	const noTip = () => {
		tip?.remove();
		tip = null;
	};
	return [
		naming,
		dropCursor(),
		EditorView.domEventHandlers({
			keydown(e) {
				plain = e.shiftKey && e.key.toLowerCase() === 'v';
				return false;
			},
			paste(e, view) {
				const data = e.clipboardData;
				if (!data || view.state.readOnly) return false;
				const text = data.getData('text/plain');
				const f = [...data.files].find(isPicture);
				// with text it was copied from Word or a spreadsheet, and is a picture of that
				if (f && !text.trim()) {
					e.preventDefault();
					const ending = { 'image/jpeg': 'jpg', 'image/svg+xml': 'svg' }[f.type];
					const { from, to } = view.state.selection.main;
					void picture(view, spot(from, to), f, `picture.${ending ?? f.type.slice(6)}`, true);
					return true;
				}
				if (plain || !smart(view, text, data.getData('text/html'))) return false;
				e.preventDefault();
				return true;
			},
			dragover(e, view) {
				const files = [...(e.dataTransfer?.items ?? [])].filter((i) => i.kind === 'file');
				if (!files.length || view.state.readOnly) return false;
				e.preventDefault();
				if (!tip) document.body.append((tip = el('div', 'tip')));
				// Firefox doesn't say yet what kind of file it is
				const pictures = files.every((f) => isPicture(f) || !f.type || f.type.includes('moz-file'));
				tip.textContent = pictures ? 'Put the picture here' : 'Add it to the files';
				Object.assign(tip.style, { left: `${e.clientX + 14}px`, top: `${e.clientY + 18}px` });
				return false;
			},
			dragleave(e, view) {
				if (!view.dom.contains(e.relatedTarget as Node)) noTip();
				return false;
			},
			drop(e, view) {
				noTip();
				const files = [...(e.dataTransfer?.files ?? [])];
				if (!files.length) return false;
				e.preventDefault();
				if (view.state.readOnly) return true;
				const at = view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
				view.dispatch({ selection: { anchor: at } });
				const start = spot(at);
				void (async () => {
					let here: Spot | undefined;
					for (const f of files.filter(isPicture))
						here = (await picture(view, here ?? start, f, f.name, false, here && ', ')) ?? here;
					const others = files.filter((f) => !isPicture(f));
					if (others.length) await upload(ws, others, parentOf(path()));
				})();
				return true;
			}
		})
	];
}
