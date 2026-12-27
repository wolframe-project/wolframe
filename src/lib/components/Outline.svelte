<script lang="ts">
	// Below the files: the headings of the whole document in printed order, and its words.
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { untrack } from 'svelte';
	import { count } from '#lib/api.ts';
	import type { HeadingAt, Outline } from '#lib/core/types.ts';
	import { prefs, remember } from '#lib/prefs.svelte.ts';
	import type { Workspace } from '#lib/workspace.svelte.ts';

	let {
		ws,
		gone
	}: {
		ws: Workspace;
		/** A heading was clicked. */
		gone: () => void;
	} = $props();

	let outline = $state.raw<Outline | null>(null);
	let selected = $state(0);

	// after a pause, not after every letter
	$effect(() => {
		if (!ws.compiler || ws.compiler.busy) return;
		const { compiler } = ws;
		const t = setTimeout(
			async () => {
				const now = await compiler.outline();
				if (now) outline = now;
			},
			untrack(() => outline) ? 300 : 0
		);
		return () => clearTimeout(t);
	});
	$effect(() => {
		const { compiler, file, selection } = ws;
		const ranges = selection?.ranges.filter(([from, to]) => from < to) ?? [];
		if (!compiler || !ranges.length || file?.id !== selection!.id || !file.path.endsWith('.typ'))
			return void (selected = 0);
		const path = '/' + file.path;
		let over = false;
		const t = setTimeout(async () => {
			const n = await compiler.steady(() => compiler.words(path, ranges));
			if (!over) selected = n ?? 0;
		}, 150);
		return () => {
			over = true;
			clearTimeout(t);
		};
	});

	/** Those that are printed. */
	const headings = $derived(outline?.headings.filter((h) => h.words !== null) ?? []);
	const top = $derived(Math.min(...headings.map((h) => h.level)));
	const current = $derived.by(() => {
		const head = ws.selection?.id === ws.file?.id ? ws.selection?.ranges[0]?.[0] : undefined;
		if (!ws.file || head === undefined) return null;
		const path = '/' + ws.file.path;
		return headings.findLast((h) => h.path === path && h.pos <= head) ?? null;
	});
	const number = (n: number) => n.toLocaleString('en');
	const words = $derived(
		outline &&
			(selected
				? `${number(selected)} of ${number(outline.words)} words`
				: count(outline.words, 'word').replace(/^\d+/, number(outline.words)))
	);
	const Fold = $derived(prefs.outline ? ChevronDown : ChevronRight);

	let list = $state<HTMLElement>();
	$effect(() => {
		if (current) list?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
	});
	function go(h: HeadingAt) {
		ws.goto(h.path, h.pos);
		gone();
	}
</script>

<section
	aria-label="Outline"
	data-tour="outline"
	class={['flex flex-col border-t', prefs.outline ? 'min-h-40 flex-1' : 'shrink-0']}
>
	<div class={['flex h-9 shrink-0 items-center pr-3 pl-2.5 text-xs', prefs.outline && 'border-b']}>
		<button
			class="flex items-center gap-1.25 rounded-[5px] pr-1 font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
			aria-expanded={prefs.outline}
			onclick={() => remember({ outline: !prefs.outline })}
		>
			<Fold class="size-3.25 text-muted-foreground" />Outline
		</button>
		<span class="ml-auto truncate pl-2 text-muted-foreground tabular-nums">{words ?? ''}</span>
	</div>
	{#if prefs.outline}
		<div bind:this={list} class="min-h-0 flex-1 overflow-auto py-1">
			{#each headings as h, i (i)}
				<button
					data-heading
					aria-current={h === current}
					title={h.text}
					class="flex h-6.5 w-full items-center gap-2 pr-2.5 pl-3 text-left text-[13px] outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current=true]:bg-muted aria-[current=true]:font-medium aria-[current=true]:shadow-[inset_2px_0_0_var(--foreground)]"
					onclick={() => go(h)}
				>
					{#each { length: h.level - top }, i (i)}
						<span
							class="relative h-6.5 w-3.5 shrink-0 before:absolute before:inset-y-0 before:left-1.5 before:border-l before:border-line2"
						></span>
					{/each}
					<span class="min-w-0 truncate">{h.text || '…'}</span>
					{#if h.level === top}
						<small class="ml-auto text-[11.5px] font-normal text-muted-foreground tabular-nums">
							{number(h.words!)}
						</small>
					{/if}
				</button>
			{:else}
				{#if outline}
					<p class="px-3 py-1.5 text-[13px] leading-normal text-muted-foreground">
						Headings of the document appear here.
					</p>
				{/if}
			{/each}
		</div>
	{/if}
</section>
