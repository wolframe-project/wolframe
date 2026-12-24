<script lang="ts">
	// The line that brings a package into a document, to copy; `short`: only the button.
	import Check from '@lucide/svelte/icons/check';
	import Copy from '@lucide/svelte/icons/copy';
	import { importLine } from '#lib/package.ts';

	let {
		name,
		version,
		short = false
	}: { name: string; version: string; short?: boolean } = $props();
	const line = $derived(importLine(name, version));
	let copied = $state(false);
	async function copy() {
		await navigator.clipboard.writeText(line);
		copied = true;
		setTimeout(() => (copied = false), 1500);
	}
</script>

{#snippet button(label: string)}
	<button
		title="Copy the import line"
		aria-label={label}
		class="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
		onclick={copy}
	>
		{#if copied}<Check class="size-3.75" />{:else}<Copy class="size-3.75" />{/if}
	</button>
{/snippet}

{#if short}
	{@render button(`Copy the import line of ${version}`)}
{:else}
	<div class="mt-3 flex h-9 items-center rounded-lg bg-muted pr-1 pl-3 font-mono text-[12.5px]">
		<span class="min-w-0 flex-1 truncate">{line}</span>
		{@render button('Copy the import line')}
	</div>
{/if}
