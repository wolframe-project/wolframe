// What would solve a problem: at the underlined place, and with Ctrl/Cmd+. at the cursor.
import { StateEffect, StateField, type Extension } from '@codemirror/state';
import {
	closeHoverTooltips,
	EditorView,
	hoverTooltip,
	keymap,
	showTooltip,
	type TooltipView
} from '@codemirror/view';
import { toast } from 'svelte-sonner';
import { write } from '../across.ts';
import type { Diagnostic } from '../core/types.ts';
import { nameOf } from '../tree.ts';
import type { Workspace } from '../workspace.svelte.ts';
import { el } from './docs.ts';
import { problemsAt } from './typst.ts';

/** Text with code between ` and `. */
export const pieces = (text: string) =>
	text
		.split(/`([^`\n]+)`/)
		.map((text, i) => ({ text, code: i % 2 === 1 }))
		.filter((p) => p.text);
const said = (text: string) => pieces(text).map((p) => (p.code ? el('code', '', p.text) : p.text));

/** Does it with the problem as it is now, if it is still there. */
async function current(ws: Workspace, p: Diagnostic, has: (p: Diagnostic) => boolean) {
	const { compiler } = ws;
	if (!compiler || ws.readOnly) return null;
	if (!compiler.fresh || !compiler.problems.includes(p)) await compiler.idle();
	const same = compiler.problems
		.filter((q) => q.path === p.path && q.message === p.message && has(q))
		.sort((a, b) => Math.abs(a.from - p.from) - Math.abs(b.from - p.from))[0];
	if (same && compiler.fresh && !ws.readOnly) return same;
	toast('The text has changed meanwhile', { id: 'fix' });
	return null;
}
async function fix(ws: Workspace, p: Diagnostic, label: string) {
	const of = (q: Diagnostic) => q.fixes.find((f) => f.label === label);
	const now = await current(ws, p, (q) => !!of(q));
	const changes = now && of(now)!.changes;
	if (!changes?.length) return;
	const { path } = changes[0];
	if (ws.view && path === '/' + ws.file?.path) {
		ws.change(
			changes.map(({ from, to, text }) => ({ from, to, insert: text })),
			'fix'
		);
		ws.view.focus(); // (for the way back)
	} else ws.step(() => write(ws.sync.doc, changes), `Fixed in ${nameOf(path)}`);
}
/** What `@…` stands there, if it means a source there isn't. */
function missing(ws: Workspace, p: Diagnostic): string | null {
	if (!/does not exist/.test(p.message)) return null;
	const text = ws.files.find((f) => '/' + f.path === p.path)?.text?.toString() ?? '';
	return /^@([\p{L}\p{N}_.-]+)$/u.exec(text.slice(p.from, p.to))?.[1] ?? null;
}
async function find(ws: Workspace, p: Diagnostic) {
	const now = await current(ws, p, (q) => !!missing(ws, q));
	if (!now) return;
	ws.goto(now.path!, now.from);
	ws.cite(now.from, now.to, missing(ws, now)!);
}

export type Action = { label: string; run: () => Promise<void> };
export function actions(ws: Workspace, p: Diagnostic): Action[] {
	if (ws.readOnly) return [];
	const all = p.fixes.map(({ label }) => ({ label, run: () => fix(ws, p, label) }));
	return missing(ws, p) ? [...all, { label: 'Find a source…', run: () => find(ws, p) }] : all;
}

const DRAWN = {
	error: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM15 9l-6 6M9 9l6 6',
	warning: 'M12 4 2.5 20.5h19ZM12 10v4M12 17h.01',
	fix: 'M9 18h6M10 21h4M8.5 14.5a6 6 0 1 1 7 0c-.6.6-.9 1.2-1 2h-5c-.1-.8-.4-1.4-1-2Z'
};
function icon(name: keyof typeof DRAWN) {
	const make = (tag: string, all: Record<string, string>) => {
		const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
		for (const [k, v] of Object.entries(all)) e.setAttribute(k, v);
		return e;
	};
	const svg = make('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: `cm-fix-${name}` });
	svg.append(make('path', { d: DRAWN[name] }));
	return svg;
}
/** The problems with their fixes. */
function field(view: EditorView, ws: Workspace, all: Diagnostic[], close: () => void) {
	const dom = el('div', 'cm-fix');
	for (const p of all) {
		const text = el('div', 'cm-fix-text', icon(p.severity), el('p', '', ...said(p.message)));
		for (const hint of p.hints) text.append(el('small', '', ...said(hint)));
		dom.append(text);
		const buttons = actions(ws, p).map(({ label, run }) => {
			const b = el('button', '', icon('fix'), el('span', '', ...said(label)));
			b.type = 'button';
			b.onclick = () => {
				close();
				view.focus();
				void run();
			};
			return b;
		});
		if (buttons.length) dom.append(el('div', 'cm-fix-all', ...buttons));
	}
	return dom;
}

type Asked = { pos: number; create: (view: EditorView) => TooltipView };
const ask = StateEffect.define<Asked | null>();
/** Called up with the keyboard. */
const asked = StateField.define<Asked | null>({
	create: () => null,
	update(now, tr) {
		if (tr.docChanged || tr.selection) now = null;
		for (const e of tr.effects) if (e.is(ask)) now = e.value;
		return now;
	},
	provide: (f) => showTooltip.compute([f], (state) => state.field(f))
});

function atCursor(view: EditorView, ws: Workspace) {
	const { head } = view.state.selection.main;
	const line = view.state.doc.lineAt(head);
	let all = problemsAt(view.state, head);
	// (otherwise the ones of the line)
	if (!all.length) all = problemsAt(view.state, line.from, line.to);
	if (!all.length) return void toast('Nothing to fix here', { id: 'fix' });
	const close = () => view.dispatch({ effects: ask.of(null) });
	const create = (view: EditorView): TooltipView => {
		const dom = field(view, ws, all, close);
		const buttons = [...dom.querySelectorAll('button')];
		dom.tabIndex = -1;
		dom.setAttribute('role', 'dialog');
		dom.setAttribute('aria-label', 'Problem');
		dom.onkeydown = (e) => {
			const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
			const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
			if (step && buttons.length) buttons[(at + step + buttons.length) % buttons.length].focus();
			else if (e.key === 'Escape') {
				close();
				view.focus();
			} else return;
			e.preventDefault();
			e.stopPropagation();
		};
		dom.addEventListener('focusout', (e) => {
			if (!dom.contains(e.relatedTarget as Node) && document.hasFocus()) setTimeout(close);
		});
		return { dom, mount: () => requestAnimationFrame(() => (buttons[0] ?? dom).focus()) };
	};
	view.dispatch({ effects: ask.of({ pos: head, create }) });
}

export const fixing = (ws: Workspace): Extension => [
	asked,
	hoverTooltip((view, pos, side) => {
		const all = problemsAt(view.state, pos).filter(
			(p) => !(p.from === pos && side < 0) && !(p.to === pos && side > 0)
		);
		if (!all.length || view.state.field(asked)) return null;
		const close = () => view.dispatch({ effects: closeHoverTooltips });
		return {
			pos: Math.min(...all.map((p) => p.from)),
			above: false,
			create: (view) => ({ dom: field(view, ws, all, close) })
		};
	}),
	keymap.of([
		{
			key: 'Mod-.',
			preventDefault: true,
			run: (view) => (atCursor(view, ws), true)
		}
	])
];
