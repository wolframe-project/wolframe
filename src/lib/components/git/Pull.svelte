<script lang="ts">
	// What a pull will do, before it does it.
	import FileText from '@lucide/svelte/icons/file-text';
	import Lightbulb from '@lucide/svelte/icons/lightbulb';
	import { count } from '#lib/api.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import type { Git } from '#lib/git.svelte.ts';
	import type { GitPull } from '#lib/git.ts';
	import { when } from '#lib/when.ts';
	import Head from './Head.svelte';
	import Row from './Row.svelte';
	import Say from './Say.svelte';

	let { git, p }: { git: Git; p: GitPull } = $props();

	const shared = $derived(!!git.state?.repo.shared);
	const changes = $derived(p.changes.filter((c) => c.files.length));
	const n = $derived(p.places.length);
</script>

<Head title="Pull {count(p.commits.length, 'commit')}" repo={git.state?.repo} close={git.close} />
<div class="min-h-0 overflow-auto">
	<section class="px-5 pb-4.5">
		<div
			class="grid max-h-45 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3.5 overflow-auto"
		>
			{#each p.commits as c (c.id)}
				<span class="truncate leading-7.5" title={c.message}>{c.message}</span>
				<span class="max-w-32 truncate text-[12.5px] text-muted-foreground">{c.who}</span>
				<span class="text-[12.5px] whitespace-nowrap text-muted-foreground">{when(c.at)}</span>
			{/each}
		</div>
	</section>
	<section class="border-t px-5 pt-4 pb-4.5">
		<h3 class="mb-2 font-semibold">What will change here</h3>
		{#each changes as c, i (c.doc)}
			{#if shared}
				<div
					class={['mb-1 flex gap-2 text-[12.5px] font-medium text-muted-foreground', i && 'mt-3']}
				>
					<FileText class="size-4 shrink-0" /><span class="truncate">{c.title}</span>
				</div>
			{/if}
			{#each c.files as f (f.path)}<Row file={f} />{/each}
		{:else}
			{#if !n}<p class="text-muted-foreground">Nothing: it is all the same here already.</p>{/if}
		{/each}
		{#if p.left.length}
			<p
				class="mt-3 text-[12.5px] leading-normal text-muted-foreground"
				title={p.left.slice(0, 50).join('\n')}
			>
				{count(p.left.length, 'file')} a document can’t hold {p.left.length === 1
					? 'stays'
					: 'stay'} only in the repository.
			</p>
		{/if}
		{#if n}
			<Say icon={Lightbulb} class="mt-3">
				{n === 1 ? 'In 1 place' : `In ${n} places`} both sides have changed the same thing. You decide
				{n === 1 ? 'there.' : 'there, one after the other.'}
			</Say>
		{:else if changes.length}
			<p class="mt-3 leading-[1.55] text-muted-foreground">
				The version before stays in the history as “Before pulling from Git”.
			</p>
		{/if}
		{#if git.trouble}<Say bad class="mt-3">{git.trouble.message}</Say>{/if}
	</section>
</div>
<footer class="flex shrink-0 items-center justify-end gap-2 border-t px-5 pt-3.5 pb-4.5">
	<Button variant="ghost" class="text-[13px] text-muted-foreground" onclick={git.close}>
		Cancel
	</Button>
	{#if n}
		<Button class="text-[13px]" onclick={() => (git.view = 'places')}>
			Decide {count(n, 'place')}
		</Button>
	{:else}
		<Button class="text-[13px]" disabled={!!git.busy} onclick={git.go}>
			{git.busy ? 'Pulling…' : 'Pull'}
		</Button>
	{/if}
</footer>
