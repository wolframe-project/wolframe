<script lang="ts">
	// Something to know before pressing the button of a dialog.
	import type { Component, Snippet } from 'svelte';

	let {
		icon: Icon,
		bad = false,
		children
	}: { icon: Component<{ class?: string }>; bad?: boolean; children: Snippet } = $props();
</script>

<div
	class={['mt-3 flex gap-2.25 rounded-[9px] px-3 py-2.25', bad ? 'bg-destructive/8' : 'bg-muted']}
>
	<Icon class="mt-0.5 size-3.75 shrink-0 {bad ? 'text-destructive' : ''}" />
	<div class="min-w-0 flex-1 wrap-anywhere">{@render children()}</div>
</div>
