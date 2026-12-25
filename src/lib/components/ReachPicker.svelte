<script lang="ts">
	// Where a package may be used, and what it would mean to choose that.
	import Check from '@lucide/svelte/icons/check';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import { toast } from 'svelte-sonner';
	import { api, count } from '#lib/api.ts';
	import type { Effect, Reach } from '#lib/server/own.ts';
	import { reaches } from '#lib/reach.ts';
	import type { Team } from '#lib/server/teams.ts';
	import MoreMenu from './app/MoreMenu.svelte';
	import Note from './app/Note.svelte';
	import * as Menu from './ui/dropdown-menu/index.ts';

	let {
		doc,
		name,
		ofTeam,
		value = $bindable(),
		means = $bindable()
	}: {
		doc: string;
		/** The package's. */
		name: string;
		/** It belongs to a team. */
		ofTeam: boolean;
		value: Reach;
		/** Null while it isn't known. */
		means: Effect | null;
	} = $props();

	let teams = $state.raw<Team[]>([]);
	$effect(() => {
		if (!ofTeam)
			api<Team[]>('GET', '/api/team').then(
				(t) => (teams = t),
				() => {}
			);
	});
	const all = $derived(reaches(ofTeam).filter((r) => r.who !== 'teams' || teams.length));
	const query = $derived(
		new URLSearchParams([['who', value.who], ...value.teams.map((t) => ['team', t])]).toString()
	);
	$effect(() => {
		const url = `/api/doc/${doc}/package/effect?${query}`;
		means = null;
		if (value.who === 'teams' && !value.teams.length) return;
		let old = false;
		let again: ReturnType<typeof setTimeout>;
		// nothing can be chosen before it is known who is left out
		const ask = async (first = true) => {
			try {
				const e = await api<Effect>('GET', url);
				if (!old) means = e;
			} catch (e) {
				if (old) return;
				if (first) toast((e as Error).message);
				again = setTimeout(() => ask(false), 3000);
			}
		};
		void ask();
		return () => {
			old = true;
			clearTimeout(again);
		};
	});
	const n = $derived(means ? means.left.docs.length + means.left.more : 0);
	const and = (l: string[]) => new Intl.ListFormat('en-GB').format(l);
	function toggle(id: string) {
		const teams = value.teams.includes(id)
			? value.teams.filter((t) => t !== id)
			: [...value.teams, id];
		value = { who: 'teams', teams };
	}
</script>

<div class="mt-3 flex items-center">
	<span class="flex-1 text-muted-foreground">Can be used in</span>
	<MoreMenu
		title="Where it can be used"
		text={reaches(ofTeam).find((r) => r.who === value.who)?.label}
		class="bg-muted font-normal"
	>
		{#each all as r (r.who)}
			<Menu.Item
				class="w-82 items-start py-2"
				onSelect={() =>
					(value = {
						who: r.who,
						teams: r.who === 'teams' && teams.length === 1 ? [teams[0].id] : []
					})}
			>
				<span class="flex-1">
					{r.label}<small class="block text-xs text-muted-foreground">{r.hint}</small>
				</span>
				<Check class={r.who === value.who ? '' : 'invisible'} />
			</Menu.Item>
		{/each}
	</MoreMenu>
</div>
{#if value.who === 'teams'}
	<div role="group" aria-label="Teams" class="mt-1 rounded-[9px] bg-muted px-3 py-1">
		{#each teams as t (t.id)}
			{const on = $derived(value.teams.includes(t.id))}
			<label class="flex h-8.5 items-center gap-2.25">
				<input type="checkbox" checked={on} onchange={() => toggle(t.id)} class="peer sr-only" />
				<span
					class="grid size-4 place-items-center rounded-[5px] border border-ring peer-checked:border-foreground peer-checked:bg-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring"
				>
					{#if on}<Check class="size-3 text-background" strokeWidth={3} />{/if}
				</span>
				<span class="truncate">{t.name}</span>
			</label>
		{/each}
	</div>
{/if}
{#if means?.less}
	{#if n}
		<Note icon={TriangleAlert}>
			{count(n, 'document')} outside {n === 1 ? 'uses it. It keeps' : 'use it. They keep'}
			{and(means.left.versions)}, but won't get newer versions.
			<ul class="mt-2 max-h-40 overflow-auto">
				{#each means.left.docs as d (d.id)}
					<li class="flex h-6.5 items-center gap-2.5">
						<a href="/d/{d.id}" target="_blank" class="min-w-0 flex-1 truncate hover:underline">
							{d.title}
						</a>
						<span class="truncate text-muted-foreground">{d.ownerName}</span>
					</li>
				{/each}
				{#if means.left.more}
					<li class="flex h-6.5 items-center text-muted-foreground">
						{means.left.docs.length ? 'and ' : ''}{count(means.left.more, 'document')} you can't open
					</li>
				{/if}
			</ul>
		</Note>
	{:else}
		<Note icon={Check}>No document outside uses it.</Note>
	{/if}
{/if}
{#each means?.needs ?? [] as p (p.spec)}
	<Note icon={TriangleAlert}>
		It imports {p.spec}, which {p.released === null
			? "isn't released or can't be used here"
			: !p.released
				? "isn't released"
				: p.own
					? `can only be used in ${ofTeam ? "the team's" : 'your'} documents`
					: 'can be used in fewer documents'}. Elsewhere, {name} will show an error.
	</Note>
{/each}
