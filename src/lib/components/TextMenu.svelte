<script lang="ts">
	// A right click in the text: fixes, suggestions for a word, the table, tidying.
	import Lightbulb from '@lucide/svelte/icons/lightbulb';
	import Plus from '@lucide/svelte/icons/plus';
	import Table2 from '@lucide/svelte/icons/table-2';
	import TextAlignStart from '@lucide/svelte/icons/text-align-start';
	import { untrack } from 'svelte';
	import type { Looked } from '#lib/core/types.ts';
	import { actions, type Action } from '#lib/editor/fixing.ts';
	import { format, FORMAT_KEYS } from '#lib/editor/format.ts';
	import type { Clicked } from '#lib/editor/menu.ts';
	import { placeOf, spotAt } from '#lib/editor/spot.ts';
	import { addWord } from '#lib/project.ts';
	import { WHY } from '#lib/table.svelte.ts';
	import type { Workspace } from '#lib/workspace.svelte.ts';
	import Said from './app/Said.svelte';
	import * as Menu from './ui/dropdown-menu/index.ts';

	let { ws, at, close }: { ws: Workspace; at: Clicked | null; close: () => void } = $props();

	type Shown = {
		word?: { text: string; suggestions: string[]; put: (by: string) => void };
		problem?: { message: string; actions: Action[] };
		table?: Looked;
		editTable: () => void;
		/** The click was on what is selected. */
		selection: boolean;
	};
	let shown = $state.raw<Shown | null>(null);
	let open = $state(false);
	/** The focus stays where what was chosen has put it. */
	let away = false;
	let place = { x: 0, y: 0 };
	const anchor = { getBoundingClientRect: () => new DOMRect(place.x, place.y, 0, 0) };

	$effect(() => {
		const a = at;
		if (a) untrack(() => void show(a));
	});
	async function show(a: Clicked) {
		const { view, file, compiler } = ws;
		if (!view || !file?.text || !compiler) return close();
		const path = '/' + file.path;
		const shared = file.text;
		const here = spotAt(shared, a.pos);
		const now = () => placeOf(ws.sync.doc, here).from;
		const { from, to } = view.state.selection.main;
		const all = a.problem ? actions(ws, a.problem) : [];
		const [word, table] = await Promise.all([
			a.word && wordOf(a.word),
			a.table ? compiler.steady(() => compiler.table(path, now())) : null
		]);
		if (at !== a) return;
		close();
		if (ws.file?.text !== shared) return;
		place = a;
		shown = {
			word: word ?? undefined,
			problem: a.problem && all.length ? { message: a.problem.message, actions: all } : undefined,
			table: table ?? undefined,
			editTable: () => void ws.editTable(now()),
			selection: from < to && from <= a.pos && a.pos <= to
		};
		away = false;
		open = true;
	}
	async function wordOf({ from, to }: { from: number; to: number }) {
		const { view, file, compiler } = ws;
		const shared = file!.text!;
		const text = shared.toString().slice(from, to);
		const spot = spotAt(shared, from, to);
		// (long words can take a while)
		const late = new Promise<null>((ok) => setTimeout(() => ok(null), 1000));
		const all = await Promise.race([compiler!.steady(() => compiler!.suggest(text)), late]);
		return {
			text,
			suggestions: all ?? [],
			put(by: string) {
				const { from, to } = placeOf(ws.sync.doc, spot);
				if (ws.file?.text !== shared || view!.state.sliceDoc(from, to) !== text) return;
				view!.dispatch({
					changes: { from, to, insert: by },
					selection: { anchor: from + by.length },
					userEvent: 'input.spelling'
				});
			}
		};
	}
</script>

<Menu.Root bind:open>
	<Menu.Content
		customAnchor={anchor}
		align="start"
		sideOffset={0}
		class="calm-menu w-auto max-w-100 min-w-62"
		aria-label="What can be done here"
		onCloseAutoFocus={(e) => {
			e.preventDefault();
			if (!away) ws.view?.focus();
		}}
	>
		{#if shown}
			{const { word, problem, table, selection, editTable } = $derived(shown)}
			{#if problem}
				<p class="px-2.5 pt-1.5 pb-1 text-xs font-semibold text-muted-foreground">
					<Said text={problem.message} />
				</p>
				{#each problem.actions as { label, run } (label)}
					<Menu.Item onSelect={run}><Lightbulb /><span><Said text={label} /></span></Menu.Item>
				{/each}
				<Menu.Separator />
			{/if}
			{#if word}
				{#each word.suggestions as s, i (s)}
					<Menu.Item class={i ? '' : 'font-semibold'} onSelect={() => word.put(s)}>{s}</Menu.Item>
				{:else}
					<Menu.Item disabled>No suggestions</Menu.Item>
				{/each}
				<Menu.Separator />
				<Menu.Item onSelect={() => addWord(ws.sync.doc, word.text)}>
					<Plus />Add to this document’s words
				</Menu.Item>
				<Menu.Separator />
			{/if}
			{#if table && 'table' in table}
				<Menu.Item
					onSelect={() => {
						away = true;
						editTable();
					}}
				>
					<Table2 />Edit table…
				</Menu.Item>
			{:else if table}
				<Menu.Item disabled class="text-muted-foreground data-disabled:opacity-100">
					<Table2 /><span>Edit table…<small class="block text-xs">{WHY[table.no]}</small></span>
				</Menu.Item>
			{/if}
			<Menu.Item onSelect={() => format(ws, !selection)}>
				<TextAlignStart />Format {selection ? 'the selection' : 'this file'}
				<Menu.Shortcut>{FORMAT_KEYS}</Menu.Shortcut>
			</Menu.Item>
			<Menu.Separator />
			<p class="px-2.5 pt-1 pb-1.5 text-xs text-muted-foreground">
				Shift and a right click: the browser’s menu
			</p>
		{/if}
	</Menu.Content>
</Menu.Root>
