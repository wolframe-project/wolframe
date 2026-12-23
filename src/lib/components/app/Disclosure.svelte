<script lang="ts">
	// A section that opens on demand ("More options").
	import type { Snippet } from 'svelte';
	import { cn } from '#lib/utils.ts';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';

	let {
		label,
		open = $bindable(false),
		class: className,
		children
	}: { label: string; open?: boolean; class?: string; children: Snippet } = $props();
</script>

<div class={className}>
	<button
		type="button"
		aria-expanded={open}
		class="flex min-h-8 items-center gap-1.5 rounded-md text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
		onclick={() => (open = !open)}
	>
		<ChevronRight
			class={cn('size-3.5 transition-transform motion-reduce:transition-none', open && 'rotate-90')}
		/>{label}
	</button>
	{#if open}{@render children()}{/if}
</div>
