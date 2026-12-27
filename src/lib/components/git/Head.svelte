<script lang="ts">
	// The top of the Git window: what it is about, and the repository.
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import X from '@lucide/svelte/icons/x';
	import type { Snippet } from 'svelte';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import type { GitRepo } from '#lib/git.ts';

	let {
		title,
		repo = null,
		close,
		more
	}: { title: string; repo?: GitRepo | null; close: () => void; more?: Snippet } = $props();
</script>

<header class="flex shrink-0 items-center gap-2.5 pt-4 pr-3 pb-3.5 pl-5">
	<Dialog.Title class="shrink-0 text-base leading-6 font-semibold">{title}</Dialog.Title>
	{#if repo?.web}
		<a
			href={repo.web}
			target="_blank"
			rel="noreferrer"
			title="Open it at {new URL(repo.web).host}"
			class="flex min-w-0 items-center gap-1.25 rounded-sm text-muted-foreground outline-hidden hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
		>
			<span class="truncate">{repo.name}</span><ExternalLink class="size-3.25 shrink-0" />
		</a>
	{:else if repo}
		<span class="truncate text-muted-foreground" title={repo.site}>{repo.name}</span>
	{/if}
	<span class="flex-1"></span>
	{@render more?.()}
	<button
		aria-label="Close"
		title="Close (Escape)"
		class="grid size-8.5 shrink-0 place-items-center rounded-lg text-muted-foreground outline-hidden hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
		onclick={close}
	>
		<X class="size-4" />
	</button>
</header>
