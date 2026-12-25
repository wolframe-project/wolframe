<script lang="ts">
	// Before a whole version is brought back: what that changes, and who has the document open.
	import Users from '@lucide/svelte/icons/users';
	import type * as Y from 'yjs';
	import { whatChanges } from '#lib/history.ts';
	import type { Past } from '#lib/past.svelte.ts';
	import { names } from '#lib/people.ts';
	import type { Version } from '#lib/server/history.ts';
	import { moment } from '#lib/when.ts';
	import Note from './app/Note.svelte';
	import Sheet from './app/Sheet.svelte';
	import { Button } from './ui/button/index.ts';

	let {
		past,
		what,
		go,
		close
	}: {
		past: Past;
		/** Null: closed. */
		what: { version: Version; old: Y.Doc } | null;
		go: () => void;
		close: () => void;
	} = $props();

	const ready = $derived(past.sync.status === 'saved');
	const rows = $derived.by(() => {
		if (!what || !ready) return [];
		const all = whatChanges(past.sync.doc, what.old);
		const of = (says: string, ...kinds: string[]) => ({
			files: all.filter((c) => kinds.includes(c.kind)).map((c) => c.path),
			says
		});
		return [
			of('text as it was', 'changed'),
			of('as it was', 'replaced'),
			of('comes back', 'new'),
			of('is removed', 'deleted'),
			...all
				.filter((c) => c.kind === 'renamed')
				.map((c) => ({ files: [c.was!], says: `is called ${c.path} again` }))
		].filter((r) => r.files.length);
	});
	const here = $derived(past.sync.here.people.map((p) => p.display));
</script>

<Sheet
	open={!!what}
	title="Bring back the version of {what ? moment(what.version.at) : ''}?"
	{close}
>
	{#if !ready}
		<p class="mt-1.5 text-muted-foreground">Waiting for the connection to the server…</p>
	{:else if !rows.length}
		<p class="mt-1.5 text-muted-foreground">The document is the same as this version.</p>
	{:else}
		<p class="mt-1.5 text-muted-foreground">
			The document will be as it was then. What was written since stays in the history.
		</p>
	{/if}
	<ul class="mt-2">
		{#each rows as r (r.says)}
			<li class="flex min-h-6.5 items-center gap-2.5">
				<span class="min-w-0 flex-1 truncate" title={r.files.join('\n')}>{r.files.join(', ')}</span>
				<span class="max-w-1/2 truncate text-muted-foreground">{r.says}</span>
			</li>
		{/each}
	</ul>
	{#if here.length && rows.length}
		<Note icon={Users}>
			{names(here)}
			{here.length === 1 ? 'has' : 'have'} the document open. The change appears there at once.
		</Note>
	{/if}
	{#snippet buttons()}
		<Button variant="ghost" class="text-muted-foreground" onclick={close}>Cancel</Button>
		<Button disabled={!rows.length} onclick={go}>Bring back</Button>
	{/snippet}
</Sheet>
