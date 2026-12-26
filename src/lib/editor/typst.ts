// What the compiler knows, in the editor: colours, completion, hints, problems, definitions.
import {
	autocompletion,
	closeCompletion,
	snippet,
	snippetCompletion,
	type Completion,
	type CompletionContext,
	type CompletionResult
} from '@codemirror/autocomplete';
import { foldService } from '@codemirror/language';
import { EditorSelection, EditorState, Prec, type Extension } from '@codemirror/state';
import { EditorView, hoverTooltip, keymap, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import type { Compiler } from '../core/client.svelte.ts';
import type { Diagnostic } from '../core/types.ts';
import { mac } from '../keys.ts';
import type { OwnPackage } from '../server/own.ts';
import { docs } from './docs.ts';
import { hints } from './hints.ts';
import { marks, ranges } from './marks.ts';
import { goOn, wrap } from './write.ts';

const colours = marks();
const problems = marks();

const colouring = (compiler: Compiler, path: string) =>
	ViewPlugin.fromClass(
		class {
			timer: ReturnType<typeof setTimeout> | undefined;
			asked = 0;
			constructor(readonly view: EditorView) {
				void this.ask();
			}
			update(u: ViewUpdate) {
				if (u.docChanged || u.viewportChanged) void this.ask();
			}
			async ask() {
				clearTimeout(this.timer);
				const n = ++this.asked;
				const { from, to } = this.view.viewport;
				const all = await compiler.highlight(path, from, to);
				if (n !== this.asked) return;
				// another file changed meanwhile, or a new worker is starting
				if (!all) this.timer = setTimeout(() => this.ask(), compiler.failure ? 3000 : 100);
				else
					this.view.dispatch({
						effects: colours.set.of(ranges(this.view.state.doc.length, all))
					});
			}
			destroy() {
				this.asked = -1;
				clearTimeout(this.timer);
			}
		}
	);

export function showProblems(view: EditorView, path: string, all: Diagnostic[]) {
	const here = all.filter((p) => p.path === path);
	const marks = here.map((p) => ({
		from: p.from,
		to: Math.max(p.to, p.from + 1),
		class: `cm-problem cm-problem-${p.severity}`,
		what: p
	}));
	view.dispatch({ effects: problems.set.of(ranges(view.state.doc.length, marks)) });
}
/** The problems that are marked there, the smallest first. */
export function problemsAt(state: EditorState, from: number, to = from): Diagnostic[] {
	const all: { size: number; p: Diagnostic }[] = [];
	state.field(problems.field, false)?.between(from, to, (from, to, d) => {
		all.push({ size: to - from, p: d.spec.what });
	});
	return all.sort((a, b) => a.size - b.size).map(({ p }) => p);
}

// ---- completion ----

type Package = { name: string; version: string; description: string };
/** Our own can appear and change at any time: asked for whenever a list opens. */
const ownPackages = (doc: string): Promise<OwnPackage[]> =>
	fetch(`/api/packages/own${doc && `?doc=${doc}`}`, { redirect: 'manual' })
		.then((r) => (r.ok ? r.json() : []))
		.catch(() => []);
let packages: Promise<Package[]> | null = null;
const allPackages = () =>
	(packages ??= fetch('/api/packages')
		.then((r): Promise<Package[]> => (r.ok ? r.json() : Promise.reject()))
		.catch(() => {
			packages = null; // asked again next time
			return [];
		}));

const TYPES: Record<string, string> = { func: 'function', constant: 'constant', param: 'property' };

const complete =
	(compiler: Compiler, path: string) =>
	async (cx: CompletionContext): Promise<CompletionResult | null> => {
		const pkg = cx.matchBefore(/"@[\w-]*(\/[\w-]*(:[\d.]*)?)?/);
		if (pkg) {
			const [own, universe] = await Promise.all([ownPackages(compiler.id), allPackages()]);
			return {
				from: pkg.from + 1,
				validFor: /^@[\w/-]*(:[\d.]*)?$/,
				options: [
					...own
						.filter((p) => !p.trashed)
						.map((p, i) => ({
							label: `@${p.ns}/${p.name}:${p.version}`,
							detail: [!p.released && 'Not released', p.description].filter(Boolean).join(' · '),
							type: 'namespace',
							// ours first, in this order: the newest version before the older ones
							boost: Math.max(1, 99 - i)
						})),
					...universe.map((p) => ({
						label: `@preview/${p.name}:${p.version}`,
						detail: p.description,
						type: 'namespace'
					}))
				]
			};
		}
		const r = await compiler.complete(path, cx.pos, cx.explicit);
		if (!r) return null;
		const [from, all] = r;
		return {
			from,
			validFor: all.some((c) => c.over) ? undefined : /^[\p{L}\p{N}_-]*$/u,
			options: all.map((c): Completion => {
				const option = { label: c.label, detail: c.detail ?? undefined, type: TYPES[c.kind] };
				const { over, apply } = c;
				if (over && apply !== null) {
					// the list stays open while others write: only its own place moves along
					const was = cx.state.sliceDoc(...over);
					return {
						...option,
						apply(view, me, at) {
							const [a, b] = over.map((pos) => pos - from + at);
							if (view.state.sliceDoc(Math.max(0, a), b) === was) snippet(apply)(view, me, a, b);
							else closeCompletion(view);
						}
					};
				}
				if (c.apply === null) return option;
				return c.apply.includes('${')
					? snippetCompletion(c.apply, option)
					: { ...option, apply: c.apply };
			})
		};
	};

/** After `@`, below what there is: a source from elsewhere. */
const citing =
	(compiler: Compiler, path: string, cite: (from: number, to: number, typed: string) => void) =>
	async (cx: CompletionContext): Promise<CompletionResult | null> => {
		// (labels have a ":", keys don't; an address or `\@` isn't a citation)
		const start = cx.matchBefore(/@[\p{L}\p{N}_.-]*$/u);
		if (!start || cx.state.readOnly) return null;
		if (/[\\/\p{L}\p{N}]/u.test(cx.state.sliceDoc(Math.max(0, start.from - 1), start.from)))
			return null;
		const mode = await compiler.steady(() => compiler.mode(path, start.from));
		if (mode !== 'markup') return null;
		const result = (from: number, typed: string): CompletionResult => ({
			from,
			options: [
				{
					// (it is there whatever is typed)
					label: typed,
					displayLabel: 'Find a source…',
					detail: 'by author, title or DOI',
					section: LAST,
					apply: (_view, _me, from, to) => cite(from - 1, to, typed)
				}
			],
			update: (_now, from, _to, cx) => {
				const typed = cx.state.sliceDoc(from, cx.pos);
				return /^[\p{L}\p{N}_.-]*$/u.test(typed) ? result(from, typed) : null;
			}
		});
		return result(start.from + 1, start.text.slice(1));
	};
const LAST = { name: 'last', rank: 1, header: () => document.createElement('span') };

// ---- all together ----

/** Headings fold up to the next one of their level, brackets up to the line that closes them. */
const folding = foldService.of((state, from, end) => {
	const line = state.doc.lineAt(from);
	const depth = /^=+(?= )/.exec(line.text)?.[0].length;
	const indent = /^\s*/.exec(line.text)![0].length;
	if (!depth && !/[([{]\s*$/.test(line.text)) return null;
	let last = line.number;
	for (let n = line.number + 1; n <= state.doc.lines; n++) {
		const { text } = state.doc.line(n);
		if (depth) {
			const next = /^=+(?= )/.exec(text)?.[0].length;
			if (next && next <= depth) break;
			if (text.trim()) last = n;
		} else if (text.trim() && /^\s*/.exec(text)![0].length <= indent) {
			last = n - 1;
			break;
		}
	}
	return last > line.number ? { from: end, to: state.doc.line(last).to } : null;
});

/** Whether the marker of a list stands there. A line that was just written has no colours yet: it is
 *  one if the line above is. */
function isMarker(state: EditorState, at: number): boolean {
	let is = false;
	let known = false;
	state.field(colours.field).between(at, at + 1, (from, _to, d) => {
		if (from !== at) return;
		known = true;
		if (d.spec.class === 'typ-marker') is = true;
	});
	if (known) return is;
	const line = state.doc.lineAt(at);
	if (line.number === 1) return false;
	const above = state.doc.line(line.number - 1);
	const item = /^\s*(?=([-+/]|\d+\.)\s)/.exec(above.text);
	return !!item && isMarker(state, above.from + item[0].length);
}
const writing = (compiler: Compiler, path: string) => {
	type Marked = { sign: string; from: number; to: number };
	/** Bold and italic wait for the compiler; what is written until then belongs inside. */
	const marks = ViewPlugin.fromClass(
		class {
			all: Marked[][] = [];
			constructor(readonly view: EditorView) {}
			update(u: ViewUpdate) {
				if (!u.docChanged) return;
				for (const m of this.all.flat()) {
					m.from = u.changes.mapPos(m.from, -1);
					m.to = u.changes.mapPos(m.to, 1);
				}
			}
			async add(sign: string) {
				const { ranges, mainIndex } = this.view.state.selection;
				const marked = ranges.map(({ from, to }) => ({ sign, from, to }));
				this.all.push(marked);
				const mode = await compiler.steady(() => compiler.mode(path, marked[mainIndex].from));
				if (!this.all.includes(marked)) return; // another file is open
				this.all = this.all.filter((m) => m !== marked);
				const { state } = this.view;
				if (mode !== 'markup' || state.readOnly) return;
				const chosen = EditorSelection.create(
					marked.map((m) => EditorSelection.range(m.from, m.to)),
					mainIndex
				);
				const same = state.selection.ranges.every(
					(r, i) => r.from === chosen.ranges[i]?.from && r.to === chosen.ranges[i].to
				);
				const spec = wrap(state, sign, chosen);
				this.view.dispatch(
					same ? spec : { ...spec, selection: state.selection.map(state.changes(spec.changes), -1) }
				);
			}
			destroy() {
				this.all = [];
			}
		}
	);
	const mark = (sign: string) => (view: EditorView) => {
		if (!view.state.readOnly) void view.plugin(marks)?.add(sign);
		return true;
	};
	return [
		marks,
		keymap.of([
			{ key: 'Mod-b', run: mark('*'), preventDefault: true },
			{ key: 'Mod-i', run: mark('_'), preventDefault: true },
			{
				key: 'Enter',
				run(view) {
					const next = !view.state.readOnly && goOn(view.state, (at) => isMarker(view.state, at));
					if (next) view.dispatch(next);
					return !!next;
				}
			}
		])
	];
};

/** For a `.typ` file; `goto` opens a place in a file, `word` is what was clicked. */
export const typst = (
	compiler: Compiler,
	path: string,
	goto: (path: string, at: number, word: string) => void,
	/** Asks for a source to be cited there. */
	cite?: (from: number, to: number, typed: string) => void
): Extension => [
	colours.field,
	problems.field,
	colouring(compiler, path),
	folding,
	hints(compiler, path),
	// (the list of completions takes Enter first)
	Prec.high(writing(compiler, path)),
	EditorState.languageData.of(() => [
		{
			commentTokens: { line: '//', block: { open: '/*', close: '*/' } },
			closeBrackets: { brackets: ['(', '[', '{', '"', '$'] }
		}
	]),
	autocompletion({
		override: [complete(compiler, path), ...(cite ? [citing(compiler, path, cite)] : [])],
		icons: false,
		maxRenderedOptions: 60
	}),
	hoverTooltip(async (_, pos) => {
		const tip = await compiler.hover(path, pos);
		if (!tip) return null;
		return {
			pos,
			above: true,
			create() {
				if (tip.doc) return { dom: docs(tip.doc, tip.text, goto) };
				const dom = document.createElement('div');
				dom.className = tip.code ? 'cm-tip cm-tip-code' : 'cm-tip';
				dom.textContent = tip.text;
				return { dom };
			}
		};
	}),
	EditorView.domEventHandlers({
		mousedown(e, view) {
			// (Ctrl+click on a Mac is a right click)
			if (!(mac ? e.metaKey : e.ctrlKey) || e.button !== 0) return false;
			const pos = view.posAtCoords(e);
			if (pos === null) return false;
			e.preventDefault();
			const at = view.state.doc.lineAt(pos);
			const word =
				/^[\p{L}\p{N}_-]*/u.exec(
					at.text.slice(/[\p{L}\p{N}_-]*$/u.exec(at.text.slice(0, pos - at.from))!.index)
				)![0] ?? '';
			void compiler.definition(path, pos).then((d) => {
				if (d) goto(d.path, d.from, word);
			});
			return true;
		}
	})
];
