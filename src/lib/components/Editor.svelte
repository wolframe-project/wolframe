<script lang="ts">
	import { EditorState } from '@codemirror/state';
	import { EditorView } from '@codemirror/view';
	import { untrack } from 'svelte';
	import { stateFor } from '#lib/editor/index.ts';
	import { pasting } from '#lib/editor/paste.ts';
	import { marks, ranges } from '#lib/editor/marks.ts';
	import { naming } from '#lib/editor/naming.ts';
	import { spelling, type Misspelt } from '#lib/editor/spelling.ts';
	import { showProblems, typst } from '#lib/editor/typst.ts';
	import { prefs } from '#lib/prefs.svelte.ts';
	import SpellMenu from './SpellMenu.svelte';
	import type { Workspace } from '#lib/workspace.svelte.ts';

	let { ws }: { ws: Workspace } = $props();

	let box: HTMLElement;
	let view: EditorView | undefined;
	let current = { id: '', path: '' };
	/** A jump decides where to look, not where the file was left. */
	let jumped = false;
	/** Cursor and scroll position of the files that were open before. */
	const left = new Map<string, { head: number; top: number }>();

	/** What was found in all files. */
	const found = marks();
	let word = $state.raw<Misspelt | null>(null);
	let again: ((view: EditorView) => void) | undefined;

	const file = $derived(ws.file);
	const compiler = $derived(ws.compiler);
	const empty = $derived(!file);
	const text = $derived(file?.text);
	const path = $derived(file ? '/' + file.path : '');
	const readOnly = $derived(ws.readOnly);

	$effect(() => {
		ws.view = view = new EditorView({ parent: box });
		return () => view?.destroy();
	});
	// before the editor has it: the cursor in there comes after
	$effect(() => ws.sync.here.open(ws.open));
	// another file, another name for it, or no longer allowed to write
	$effect(() => {
		if (compiler && view && empty) {
			// the last file was deleted: nothing to write in
			current = { id: '', path: '' };
			view.setState(EditorState.create({ extensions: EditorView.editable.of(false) }));
		}
		if (!text || !compiler || !view) return;
		const id = ws.open;
		const v = view;
		if (current.id)
			left.set(current.id, { head: v.state.selection.main.head, top: v.scrollDOM.scrollTop });
		current = { id, path };
		ws.lastText = id;
		const spell = spelling(
			compiler,
			path,
			() => prefs.spelling && !readOnly,
			(at) => (word = at)
		);
		again = path.endsWith('.typ') ? spell.again : undefined;
		const typ = () => [
			EditorView.updateListener.of((u) => {
				const typed = u.transactions.some(
					(tr) => tr.isUserEvent('input') || tr.isUserEvent('delete')
				);
				if (prefs.follow && prefs.preview && (u.selectionSet || typed)) ws.moved();
			}),
			typst(
				compiler,
				path,
				(...a) => ws.goto(...a),
				(...a) => ws.cite(...a)
			),
			pasting(ws, compiler, id, text, () => (ws.undoOf(text, id).lastChange = Date.now())),
			spell.extension
		];
		const select = () => {
			const ranges = v.state.selection.ranges.map((r): [number, number] => [r.from, r.to]);
			ws.selection = { id, ranges };
		};
		v.setState(
			stateFor(text, ws.undoOf(text, id), ws.sync.here, {
				readOnly,
				reveal: (pos) => void ws.reveal(pos),
				extra: [
					found.field,
					EditorView.updateListener.of((u) => {
						if (u.selectionSet || u.docChanged) select();
					}),
					/\.(typ|bib|ya?ml)$/.test(path) ? naming(ws, compiler, path, text) : [],
					path.endsWith('.typ') ? typ() : []
				]
			})
		);
		select();
		const old = left.get(id);
		if (old) {
			v.dispatch({ selection: { anchor: Math.min(old.head, v.state.doc.length) } });
			jumped = false;
			requestAnimationFrame(() => {
				if (current.id === id && !jumped) v.scrollDOM.scrollTop = old.top;
			});
		}
	});
	$effect(() => {
		const all = compiler?.problems;
		if (all && view && text && path.endsWith('.typ')) showProblems(view, path, all);
	});
	$effect(() => {
		if (compiler) compiler.spelling = prefs.spelling && !readOnly;
	});
	$effect(() => {
		void [compiler?.spelled, prefs.spelling];
		if (view) again?.(view);
	});
	$effect(() => {
		const hits = ws.found.find((f) => f.file.id === file?.id)?.hits ?? [];
		void [readOnly, path]; // (then the editor started anew)
		if (!view || !text) return;
		const all = hits.map(({ from, to }) => ({ from, to, class: 'cm-found' }));
		view.dispatch({ effects: found.set.of(ranges(view.state.doc.length, all, false)) });
	});
	// runs after the file has been opened
	$effect(() => {
		const spot = ws.spot;
		if (!spot || !view || !untrack(() => text)) return;
		jumped = true;
		const at = Math.min(spot.at, view.state.doc.length);
		view.dispatch({
			selection: { anchor: at, head: Math.min(spot.to ?? at, view.state.doc.length) },
			effects: EditorView.scrollIntoView(at, { y: 'center' })
		});
		view.focus();
	});
</script>

<div bind:this={box} class="h-full min-h-0"></div>
<SpellMenu {ws} {word} close={() => (word = null)} />
