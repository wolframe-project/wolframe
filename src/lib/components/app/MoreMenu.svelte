<script lang="ts">
	// What is needed now and then sits behind one quiet button: "⋯", or the current choice as a label
	// (the calendar's view). The children are DropdownMenu items.
	import type { Snippet } from 'svelte';
	import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.ts';
	import { cn } from '#lib/utils.ts';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';

	let {
		title = 'More',
		label,
		text,
		icon,
		dot = false,
		tour,
		open = $bindable(false),
		class: className,
		children
	}: {
		title?: string;
		/** Accessible name (the title by default). */
		label?: string;
		/** Shown instead of the dots. */
		text?: string;
		/** Shown instead of the dots. */
		icon?: Snippet;
		/** There is something new in it. */
		dot?: boolean;
		/** A stop of the tour. */
		tour?: string;
		open?: boolean;
		class?: string;
		children: Snippet;
	} = $props();
</script>

<DropdownMenu.Root bind:open>
	<DropdownMenu.Trigger
		{title}
		data-tour={tour}
		aria-label={dot ? `${label ?? title}, new feedback` : (label ?? title)}
		class={cn(
			'relative flex h-8.5 min-w-8.5 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-[13px] text-muted-foreground outline-hidden hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-muted aria-expanded:text-foreground',
			text && 'font-medium text-foreground',
			className
		)}
	>
		{#if text}{text}<ChevronDown
				class="size-3.5 text-muted-foreground"
			/>{:else if icon}{@render icon()}{:else}<Ellipsis class="size-4" />{/if}
		{#if dot}
			<span
				class="absolute top-1.5 right-1.5 size-2 rounded-full bg-destructive ring-2 ring-background"
			></span>
		{/if}
	</DropdownMenu.Trigger>
	<DropdownMenu.Content
		align="end"
		sideOffset={6}
		class="calm-menu w-auto min-w-54"
		onCloseAutoFocus={(e) => {
			// "Rename" opened a field: the focus belongs there, not back on this button
			const field = document.querySelector<HTMLElement>('[data-rename]');
			if (!field) return;
			e.preventDefault();
			field.focus();
		}}
	>
		{@render children()}
	</DropdownMenu.Content>
</DropdownMenu.Root>
