<script lang="ts">
	// Somebody in a list of people, with what they may do on the right.
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import Avatar from './Avatar.svelte';

	let {
		person: p,
		children
	}: { person: { user: string; display: string; known: boolean }; children: Snippet } = $props();
</script>

<li class="flex min-h-12 items-center gap-2.5 border-t first:border-t-0" data-person={p.user}>
	<Avatar name={p.display} />
	<span class="min-w-0 flex-1">
		<span class="block truncate">{p.display}</span>
		<small class="block truncate text-xs text-muted-foreground">
			{#if p.known}{p.user}{p.user === page.data.user.name ? ', you' : ''}
			{:else}Hasn't signed in yet. Is the name right?{/if}
		</small>
	</span>
	{@render children()}
</li>
