<script lang="ts">
	// Something the Git window says: what it is doing, or what went wrong.
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import type { Component, Snippet } from 'svelte';

	let {
		icon: Icon,
		bad = false,
		busy = false,
		class: more = '',
		children,
		button
	}: {
		icon?: Component<{ class?: string }>;
		bad?: boolean;
		busy?: boolean;
		class?: string;
		children: Snippet;
		button?: Snippet;
	} = $props();
</script>

<div
	role={bad ? 'alert' : 'status'}
	class={[
		'flex items-start gap-2.5 rounded-[10px] px-3.25 py-2.75 leading-normal',
		bad ? 'bg-destructive/10' : 'bg-muted',
		more
	]}
>
	{#if busy}
		<span
			class="mt-0.5 size-3.75 shrink-0 animate-spin rounded-full border-2 border-input border-t-foreground"
		></span>
	{:else if bad}
		<CircleAlert class="mt-0.5 size-4 shrink-0 text-destructive" />
	{:else if Icon}<Icon class="mt-0.5 size-4 shrink-0" />{/if}
	<span class="min-w-0 flex-1 wrap-anywhere">{@render children()}</span>
	{@render button?.()}
</div>
