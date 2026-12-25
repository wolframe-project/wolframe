<script lang="ts">
	// Who can open a document: for its owner to change, for everybody else to see.
	import Check from '@lucide/svelte/icons/check';
	import Link from '@lucide/svelte/icons/link';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import Users from '@lucide/svelte/icons/users';
	import { page } from '$app/state';
	import { api, attempt } from '#lib/api.ts';
	import { leave, WRITE_OR_READ } from '#lib/people.ts';
	import type { DocInfo } from '#lib/server/docs.ts';
	import type { People } from '#lib/server/teams.ts';
	import AddPerson from './app/AddPerson.svelte';
	import Note from './app/Note.svelte';
	import PersonRow from './app/PersonRow.svelte';
	import RoleMenu from './app/RoleMenu.svelte';
	import Sheet from './app/Sheet.svelte';
	import Team from './Team.svelte';
	import { Button } from './ui/button/index.ts';

	let {
		doc,
		close,
		left
	}: {
		/** Null: closed. */
		doc: DocInfo | null;
		close: () => void;
		/** The user can't open it any more, because they wanted that. */
		left: () => void;
	} = $props();

	let all = $state.raw<People | null>(null);
	/** Packages it uses that aren't released. */
	let missing = $state.raw<string[]>([]);
	let copied = $state(false);
	let team = $state<string | null>(null);
	const owner = $derived(doc?.role === 'owner');
	const id = $derived(doc?.id);
	const url = $derived(`/api/doc/${id}`);
	// (`doc` is a new object after every change; that must not take away what is being typed)
	$effect(() => {
		all = null;
		missing = [];
		if (id) void load();
	});
	$effect(() => {
		if (!id) return;
		if (owner)
			api<string[]>('GET', `${url}/package-use`).then(
				(m) => (missing = m),
				() => {}
			);
	});
	const load = () =>
		attempt(async () => {
			const of = id;
			const now = await api<People>('GET', `${url}/member`);
			if (of === id) all = now;
		});
	const at = (user: string) => `${url}/member/${encodeURIComponent(user)}`;
	const set = async (user: string, role: 'write' | 'read') => {
		const now = await attempt(() => api<People>('PUT', at(user), { role }));
		if (now) all = now;
		return !!now;
	};
	const remove = (user: string) =>
		attempt(async () => (all = await api<People>('DELETE', at(user))));
	const others = $derived(all?.people.filter((p) => p.role !== 'owner').length ?? 0);
	const list = $derived(new Intl.ListFormat('en-GB').format(missing));
	async function copy() {
		await navigator.clipboard.writeText(`${location.origin}/d/${doc!.id}`);
		copied = true;
		setTimeout(() => (copied = false), 1500);
	}
</script>

<Sheet
	open={!!doc}
	title={owner ? `Share “${doc?.title}”` : `Who can open “${doc?.title}”`}
	{close}
>
	{#if all && doc}
		{#if !owner}
			<p class="mt-1.5 text-muted-foreground">
				Only {doc.team ? `admins of ${doc.ownerName}` : doc.ownerName} can add or remove people.
			</p>
		{:else if !others && !all.team}
			<p class="mt-1.5 text-muted-foreground">
				Whoever you add can open it at once. Send them the link yourself.
			</p>
		{/if}
		{#if owner}
			<AddPerson
				roles={WRITE_OR_READ}
				role="write"
				there={all.people.map((p) => p.user)}
				add={set}
			/>
		{/if}
		<ul class="mt-3 max-h-[50vh] overflow-auto">
			{#if all.team}
				<li class="flex min-h-12 items-center gap-2.5">
					<span class="grid size-6.5 shrink-0 place-items-center rounded-full bg-muted">
						<Users class="size-3.5" />
					</span>
					<span class="min-w-0 flex-1">
						<span class="block truncate">{all.team.name}</span>
						<small class="block text-xs text-muted-foreground">
							{all.team.people === 1 ? '1 person' : `${all.team.people} people`}, each with their
							role in the team
						</small>
					</span>
					{#if !doc.guest}
						<Button variant="ghost" onclick={() => (team = all!.team!.id)}>People…</Button>
					{/if}
				</li>
			{/if}
			{#each all.people as p (p.user)}
				<PersonRow person={p}>
					{#if p.role === 'owner'}
						<span class="pr-2 text-muted-foreground">Owner</span>
					{:else if owner}
						<RoleMenu
							value={p.role}
							roles={WRITE_OR_READ}
							label="Role of {p.display}"
							choose={(role) => set(p.user, role)}
							remove={() => remove(p.user)}
						/>
					{:else}
						<span class="pr-2 text-muted-foreground">
							{WRITE_OR_READ.find((r) => r.value === p.role)?.label}
						</span>
					{/if}
				</PersonRow>
			{/each}
		</ul>
		{#if missing.length}
			<Note icon={TriangleAlert}>
				It uses <b class="font-medium">{list}</b>, which {missing.length === 1 ? "isn't" : "aren't"}
				released. Others see an error there instead of its pages.
			</Note>
		{/if}
	{/if}
	{#snippet buttons()}
		{#if owner}
			<Button variant="ghost" class="mr-auto -ml-2.5 text-muted-foreground" onclick={copy}>
				{#if copied}<Check />Copied{:else}<Link />Copy link{/if}
			</Button>
		{:else if doc?.guest}
			<Button
				variant="ghost"
				class="mr-auto -ml-2.5 text-muted-foreground"
				onclick={async () => {
					if (await leave(doc!, page.data.user.name)) left();
				}}
			>
				Leave this document…
			</Button>
		{/if}
		<Button onclick={close}>Done</Button>
	{/snippet}
</Sheet>
{#if team}
	<Team
		id={team}
		close={() => {
			team = null;
			void load();
		}}
		{left}
	/>
{/if}
