<script lang="ts" generics="T extends string | null">
	// A list to choose one entry from, in a dialog.
	import type { Component } from 'svelte';

	let {
		options,
		value = $bindable(),
		label,
		icon: Icon,
		take
	}: {
		options: { value: T; label: string; depth?: number; icon?: Component<{ class?: string }> }[];
		value: T | undefined;
		label: string;
		icon: Component<{ class?: string }>;
		/** Double click. */
		take: () => void;
	} = $props();

	function key(e: KeyboardEvent) {
		const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
		if (!by || !options.length) return;
		e.preventDefault();
		const at = options.findIndex((o) => o.value === value);
		value = options[Math.max(0, Math.min(options.length - 1, at + by))].value;
		(e.currentTarget as HTMLElement)
			.querySelectorAll<HTMLElement>('[role=option]')
			[options.findIndex((o) => o.value === value)].focus();
	}
</script>

<div
	role="listbox"
	aria-label={label}
	tabindex="-1"
	class="mt-3 max-h-57.5 overflow-auto rounded-[10px] border p-1"
	onkeydown={key}
>
	{#each options as o (o.value)}
		{const Own = $derived(o.icon ?? Icon)}
		<button
			role="option"
			aria-selected={o.value === value}
			class="flex h-8 w-full items-center gap-2.25 rounded-md pr-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring aria-selected:bg-muted aria-selected:font-medium"
			style="padding-left: {10 + (o.depth ?? 0) * 18}px"
			onclick={() => (value = o.value)}
			ondblclick={take}
		>
			<Own class="size-3.75 shrink-0 text-muted-foreground" />
			<span class="truncate">{o.label}</span>
		</button>
	{:else}
		<p class="px-2.5 py-1.5 text-muted-foreground">Nothing found</p>
	{/each}
</div>
