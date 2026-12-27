<script lang="ts">
	// The help of the editor: it stays open over the preview while somebody writes, to try things out.
	// Its content is `help.ts`.
	import MessageSquareWarning from '@lucide/svelte/icons/message-square-warning';
	import Route from '@lucide/svelte/icons/route';
	import Search from '@lucide/svelte/icons/search';
	import X from '@lucide/svelte/icons/x';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { feedback } from '#lib/feedback.svelte.ts';
	import { search } from '#lib/help.ts';
	import { keyText } from '#lib/keys.ts';
	import { Button } from './ui/button/index.ts';

	let {
		readOnly,
		narrow,
		close,
		tour
	}: {
		readOnly: boolean;
		/** It lies over everything. */
		narrow: boolean;
		close: () => void;
		tour: () => void;
	} = $props();

	let query = $state('');
	let field: HTMLInputElement;
	let list: HTMLElement;
	onMount(() => field.focus());
	const found = $derived(search(query, readOnly));
	$effect(() => {
		void query;
		list.scrollTop = 0;
	});

	/** Text in turns: outside and inside of the marks. */
	function parts(text: string, marks: [number, number][]) {
		const out: string[] = [];
		let from = 0;
		for (const [a, b] of marks) {
			if (a < from) continue;
			out.push(text.slice(from, a), text.slice(a, b));
			from = b;
		}
		return [...out, text.slice(from)];
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape, wherever the focus is in it) -->
<aside
	aria-label="Help"
	data-help-panel
	class={[
		'absolute inset-y-0 right-0 z-14 flex flex-col bg-background text-[13px]',
		narrow ? 'w-full' : 'w-98 border-l shadow-[-10px_0_30px_rgb(0_0_0/0.1)]'
	]}
	onkeydown={(e) => {
		if (e.key !== 'Escape' || e.defaultPrevented) return;
		e.preventDefault();
		if (query) query = '';
		else close();
	}}
>
	<div class="flex h-11 shrink-0 items-center pr-2 pl-4">
		<h2 class="flex-1 text-sm font-semibold">Help</h2>
		<Button variant="ghost" size="icon-sm" title="Close" aria-label="Close help" onclick={close}>
			<X />
		</Button>
	</div>
	<label class="mx-4 flex h-9 shrink-0 items-center gap-2.5 rounded-[10px] bg-muted px-3.25">
		<Search class="size-3.75 text-muted-foreground" />
		<input
			bind:this={field}
			bind:value={query}
			type="search"
			aria-label="Search the help"
			placeholder="What are you looking for?"
			autocomplete="off"
			spellcheck="false"
			class="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
		/>
	</label>
	{#if !query}
		<button
			class="mx-4 mt-3 flex shrink-0 items-center gap-2.5 rounded-[10px] border border-line2 px-3 py-2.5 text-left leading-[1.4] outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
			onclick={tour}
		>
			<Route class="size-4 shrink-0 text-muted-foreground" />
			<span>
				<b class="block font-semibold">Show me around</b>
				<span class="text-[12.5px] text-muted-foreground">
					A few stops, one minute. Nothing is changed.
				</span>
			</span>
		</button>
	{/if}
	<!-- svelte-ignore a11y_no_noninteractive_tabindex (to scroll with the keyboard) -->
	<div
		bind:this={list}
		tabindex="0"
		role="region"
		aria-label="What there is"
		class="min-h-0 flex-1 overflow-auto px-4 pt-1 pb-3 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
	>
		{#each found as { item: e, marks }, i (e.title)}
			{#if !query.trim() && e.group !== found[i - 1]?.item.group}
				<h3 class="mt-4 mb-0.5 text-xs font-semibold text-muted-foreground">{e.group}</h3>
			{/if}
			<div data-help class="border-b py-2">
				<div class="flex items-baseline gap-2.5">
					<h4 class="min-w-0 flex-1 font-semibold">
						{#each parts(e.title, marks) as p, k (k)}{#if k % 2}<mark
									class="rounded-[3px] bg-amber-300/50 text-inherit dark:bg-amber-400/35"
								>
									{p}
								</mark>{:else}{p}{/if}{/each}
					</h4>
					{#if e.keys}
						<span class="flex shrink-0 gap-1">
							{#each e.keys as k (k)}<kbd>{keyText(k)}</kbd>{/each}
						</span>
					{/if}
				</div>
				<p class="mt-0.5 leading-normal text-muted-foreground">
					{#each e.text.split('`') as p, k (k)}{#if k % 2}<code>{p}</code>{:else}{p}{/if}{/each}
				</p>
			</div>
		{:else}
			<p class="mt-4.5 text-muted-foreground" role="status">
				Nothing about that.{page.data.feedback ? ' If you miss it, tell us below.' : ''}
			</p>
		{/each}
	</div>
	{#if page.data.feedback}
		<div class="flex h-11.5 shrink-0 items-center border-t pr-2.5 pl-4 text-muted-foreground">
			Something is missing or broken?
			<Button
				variant="outline"
				size="sm"
				class="ml-auto h-7.5 text-[13px] text-foreground"
				onclick={feedback.show}
			>
				<MessageSquareWarning />Send feedback…
			</Button>
		</div>
	{/if}
</aside>

<style>
	kbd {
		padding: 0 6px;
		border-radius: 5px;
		background: var(--muted);
		font: 500 11.5px/19px var(--font-sans);
		white-space: nowrap;
	}
	code {
		padding: 0 4px;
		border-radius: 4px;
		background: var(--muted);
		color: var(--foreground);
		font:
			12px ui-monospace,
			SFMono-Regular,
			Menlo,
			monospace;
	}
</style>
