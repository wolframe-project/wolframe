// Pictures, tables and addresses that are pasted or dropped into the text.
import { StateEffect, StateField, type Extension } from '@codemirror/state';
import { dropCursor, EditorView, showTooltip, type TooltipView } from '@codemirror/view';
import { toast } from 'svelte-sonner';
import { attempt } from '../api.ts';
import type { Compiler } from '../core/client.svelte.ts';
import type { Mode } from '../core/types.ts';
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

export function pasting(
	ws: Workspace,
	compiler: Compiler,
	path: () => string,
	/** What is changed next is undone together with the change before. */
	sameStep: () => void
): Extension {
	/** Null: the text changed at that moment, for example by somebody else. */
	const modeAt = async (at: number): Promise<Mode> => {
		for (let i = 0; i < 5; i++) {
			const mode = await compiler.mode('/' + path(), at);
			if (mode) return mode;
		}
		return 'other';
	};
	const put = (view: EditorView, text: string) =>
		view.dispatch(view.state.replaceSelection(text), {
			userEvent: 'input.paste',
			scrollIntoView: true
		});
	const alive = (view: EditorView, was: string) => view.dom.isConnected && ws.open === was;

	async function picture(view: EditorView, f: File, name: string, named: boolean) {
		const was = ws.open;
		const mode = await modeAt(view.state.selection.main.head);
		await attempt(async () => {
			const made = await addPicture(ws, f, name, path());
			if (!alive(view, was) || view.state.readOnly)
				return void toast(`The picture is in the document as ${made.path}`);
			const start = `${mode === 'code' ? '' : '#'}image(`;
			const file = quoted(made.path, path());
			const at = view.state.selection.main.from;
			put(view, `${start}${file})`);
			const from = at + start.length;
			if (!named)
				view.dispatch({
					effects: ask.of({
						...made,
						from,
						to: from + file.length,
						create: (view) => field(view, made)
					})
				});
			else view.focus();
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
			const now = view.state.field(naming);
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
	function smart(view: EditorView, text: string, html: string) {
		const { from, to } = view.state.selection.main;
		const chosen = view.state.sliceDoc(from, to);
		const one = view.state.selection.ranges.length === 1;
		const address = one && chosen.trim() && /^https?:\/\/\S+$/.test(text.trim());
		const rows = address ? null : cells(html);
		if (!address && !rows) return false;
		const was = ws.open;
		void modeAt(from).then((mode) => {
			if (!alive(view, was)) return;
			if (rows && mode !== 'other') put(view, (mode === 'code' ? '' : '#') + table(rows));
			else if (address && mode === 'markup')
				put(view, `#link("${text.trim().replace(/["\\]/g, '\\$&')}")[${chosen}]`);
			else put(view, text.replace(/\r\n?/g, '\n'));
		});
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
					void picture(view, f, `picture.${ending ?? f.type.slice(6)}`, false);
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
				void (async () => {
					for (const f of files.filter(isPicture)) await picture(view, f, f.name, true);
					const others = files.filter((f) => !isPicture(f));
					if (others.length) await upload(ws, others, parentOf(path()));
				})();
				return true;
			}
		})
	];
}
