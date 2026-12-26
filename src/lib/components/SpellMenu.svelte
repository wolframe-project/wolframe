<script lang="ts">
	// Below a word that is spelt wrong: what it could have been.
	import Plus from '@lucide/svelte/icons/plus';
	import { untrack } from 'svelte';
	import type { Misspelt } from '#lib/editor/spelling.ts';
	import { placeOf, spotAt } from '#lib/editor/spot.ts';
	import { addWord } from '#lib/project.ts';
	import type { Workspace } from '#lib/workspace.svelte.ts';
	import * as Menu from './ui/dropdown-menu/index.ts';

	let { ws, word, close }: { ws: Workspace; word: Misspelt | null; close: () => void } = $props();

	type Shown = { text: string; suggestions: string[]; put: (by: string) => void };
	let shown = $state.raw<Shown | null>(null);
	let open = $state(false);
	let place = { x: 0, y: 0 };
	const anchor = { getBoundingClientRect: () => new DOMRect(place.x, place.y, 0, 0) };

	$effect(() => {
		const w = word;
		if (w) untrack(() => void show(w));
	});
	async function show(w: Misspelt) {
		const { view, file, compiler } = ws;
		if (!view || !file?.text || !compiler) return;
		const shared = file.text;
		const text = shared.toString().slice(w.from, w.to);
		const spot = spotAt(shared, w.from, w.to);
		// (long words can take a while)
		const late = new Promise<null>((ok) => setTimeout(() => ok(null), 1000));
		const suggestions = await Promise.race([compiler.steady(() => compiler.suggest(text)), late]);
		if (word !== w) return;
		close();
		place = w;
		shown = {
			text,
			suggestions: suggestions ?? [],
			put(by) {
				const { from, to } = placeOf(ws.sync.doc, spot);
				if (ws.file?.text !== shared || view.state.sliceDoc(from, to) !== text) return;
				view.dispatch({
					changes: { from, to, insert: by },
					selection: { anchor: from + by.length },
					userEvent: 'input.spelling'
				});
			}
		};
		open = true;
	}
</script>

<Menu.Root bind:open>
	<Menu.Content
		customAnchor={anchor}
		align="start"
		sideOffset={6}
		class="calm-menu w-auto min-w-54"
		aria-label="Suggestions"
		onCloseAutoFocus={(e) => {
			e.preventDefault();
			ws.view?.focus();
		}}
	>
		{#if shown}
			{const { text, suggestions, put } = $derived(shown)}
			{#each suggestions as s, i (s)}
				<Menu.Item class={i ? '' : 'font-semibold'} onSelect={() => put(s)}>{s}</Menu.Item>
			{:else}
				<Menu.Item disabled>No suggestions</Menu.Item>
			{/each}
			<Menu.Separator />
			<Menu.Item onSelect={() => addWord(ws.sync.doc, text)}>
				<Plus />Add to this document’s words
			</Menu.Item>
		{/if}
	</Menu.Content>
</Menu.Root>
