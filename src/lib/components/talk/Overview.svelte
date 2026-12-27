<script lang="ts">
	// All slides, each as it looks at its end. The projector stays where it is until one is chosen.
	import { count } from '#lib/api.ts';
	import type { Present } from '#lib/present.svelte.ts';
	import Slide from './Slide.svelte';

	let { p }: { p: Present } = $props();
	const deck = $derived(p.deck!);
	let list: HTMLElement;
	$effect(() => {
		list.children[p.picked]?.scrollIntoView({ block: 'nearest' });
	});
	/** With other columns in a narrow window, up and down still mean a row. */
	export function rows(by: 1 | -1) {
		const wide = getComputedStyle(list).gridTemplateColumns.split(' ').length;
		const to = p.picked + by * wide;
		if (deck.slides[to]) p.picked = to;
	}
</script>

<div
	bind:this={list}
	role="group"
	aria-label="All slides"
	class="grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(200px,1fr))] content-start gap-2.5 overflow-y-auto bg-(--ground) px-4 py-3"
>
	{#each deck.slides as s, i (i)}
		{const page = $derived(deck.pages[s.steps.at(-1)!.page])}
		<button
			class={[
				'min-w-0 rounded-lg p-1.5 text-left outline-hidden hover:bg-foreground/5',
				i === p.picked && 'ring-[2.5px] ring-foreground',
				s.hidden && 'opacity-50'
			]}
			aria-current={i === p.at.slide ? 'step' : undefined}
			onmousedown={(e) => e.preventDefault()}
			onclick={() => p.pick(i)}
		>
			<Slide {page} class="rounded-[3px] shadow-[0_1px_3px_rgb(0_0_0/0.18)]" />
			<span class="flex gap-1.75 px-0.5 pt-1.75 pb-0.5 text-[12.5px]">
				<b class="font-semibold tabular-nums">{i + 1}</b>
				<span class="min-w-0 flex-1 truncate">{s.title}</span>
				{#if s.hidden}
					<span class="text-muted-foreground">hidden</span>
				{:else if s.steps.length > 1}
					<span class="text-muted-foreground">{count(s.steps.length, 'step')}</span>
				{/if}
			</span>
		</button>
	{/each}
</div>
