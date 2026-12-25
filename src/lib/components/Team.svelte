<script lang="ts">
	// The people in a team, and what an admin can do with it.
	import LogOut from '@lucide/svelte/icons/log-out';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Trash from '@lucide/svelte/icons/trash-2';
	import { page } from '$app/state';
	import { api, attempt, count, LIBRARY } from '#lib/api.ts';
	import { ask, choose, say } from '#lib/choice.svelte.ts';
	import { IN_TEAM } from '#lib/people.ts';
	import type { DocInfo } from '#lib/server/docs.ts';
	import type { Person, Team, TeamRole } from '#lib/server/teams.ts';
	import AddPerson from './app/AddPerson.svelte';
	import MoreMenu from './app/MoreMenu.svelte';
	import PersonRow from './app/PersonRow.svelte';
	import RoleMenu from './app/RoleMenu.svelte';
	import Sheet from './app/Sheet.svelte';
	import { Button } from './ui/button/index.ts';
	import * as Menu from './ui/dropdown-menu/index.ts';

	let {
		id,
		close,
		left
	}: {
		id: string;
		close: () => void;
		/** The user left the team, or it is gone. */
		left: () => void;
	} = $props();

	type Whole = Team & { people: Person<TeamRole>[] };
	let team = $state.raw<Whole | null>(null);
	const me = $derived(page.data.user.name);
	const admin = $derived(team?.role === 'admin');
	const url = $derived(`/api/team/${id}`);
	$effect(() => {
		void attempt(async () => (team = await api<Whole>('GET', url)));
	});
	const changed = () => window.dispatchEvent(new Event(LIBRARY));
	const at = (user: string) => `${url}/member/${encodeURIComponent(user)}`;

	/** Somebody has to be able to manage it. */
	const alone = (user: string) =>
		!team!.people.some((p) => p.role === 'admin' && p.user !== user) &&
		team!.people.some((p) => p.role === 'admin' && p.user === user);
	const needsAdmin = () =>
		say(
			'You are the only admin',
			`${team!.name} needs an admin. Make somebody else one, then you can leave.`
		);

	async function set(user: string, role: TeamRole) {
		if (role !== 'admin' && alone(user)) {
			await needsAdmin();
			return false;
		}
		const now = await attempt(() => api<Whole>('PUT', at(user), { role }));
		if (now) team = now;
		changed();
		return !!now;
	}
	async function remove(p: Person<TeamRole>) {
		if (p.user === me) return leave();
		const ok = await choose(
			`Remove ${p.display} from ${team!.name}?`,
			[{ value: 'ok', label: 'Remove' }],
			"They can't open its documents any more. What they wrote stays."
		);
		if (ok) await attempt(async () => (team = await api<Whole>('DELETE', at(p.user))));
	}
	async function leave() {
		if (alone(me)) return void needsAdmin();
		const ok = await choose(
			`Leave ${team!.name}?`,
			[{ value: 'ok', label: 'Leave' }],
			"You can't open its documents any more until an admin adds you again. Packages you allowed in this team can't be added to its documents any more; documents that use them already keep them."
		);
		if (ok)
			await attempt(async () => {
				await api('DELETE', at(me));
				left();
				changed();
			});
	}
	async function rename() {
		const name = await ask('Rename the team', { value: team!.name, label: 'Rename' });
		if (!name) return;
		await attempt(async () => (team = await api<Whole>('PATCH', url, { name })));
		changed();
	}
	const removeTeam = () =>
		attempt(async () => {
			const { docs } = await api<{ docs: DocInfo[] }>('GET', '/api/doc');
			const its = docs.filter((d) => d.team === id);
			const trashed = its.filter((d) => d.deleted).length;
			if (its.length)
				return void say(
					`${team!.name} still has documents`,
					`${count(its.length, 'document')}${trashed ? `, ${trashed} of them in the trash` : ''}. Move them out first, or wait until the trash is empty.`
				);
			const ok = await choose(
				`Delete ${team!.name}?`,
				[{ value: 'ok', label: 'Delete team' }],
				'It has no documents. Its released packages stay, and so does their name.'
			);
			if (!ok) return;
			await api('DELETE', url);
			left();
			changed();
		});
</script>

<Sheet open title="People in {team?.name ?? '…'}" {close}>
	{#if team}
		<p class="mt-1.5 text-muted-foreground">
			{admin ? `Packages are called @${team.ns}/…` : 'Only admins can add or remove people.'}
		</p>
		{#if admin}
			<AddPerson roles={IN_TEAM} role="write" there={team.people.map((p) => p.user)} add={set} />
		{/if}
		<ul class="mt-3 max-h-[50vh] overflow-auto">
			{#each team.people as p (p.user)}
				<PersonRow person={p}>
					{#if admin}
						<RoleMenu
							value={p.role}
							roles={IN_TEAM}
							label="Role of {p.display}"
							choose={(role) => set(p.user, role)}
							remove={() => remove(p)}
							removeLabel={p.user === me ? 'Leave the team…' : 'Remove from the team…'}
						/>
					{:else}
						<span class="pr-2 text-muted-foreground">
							{IN_TEAM.find((r) => r.value === p.role)?.label}
						</span>
					{/if}
				</PersonRow>
			{/each}
		</ul>
	{/if}
	{#snippet buttons()}
		{#if admin}
			<div class="mr-auto -ml-1.5">
				<MoreMenu label="Rename, leave or delete the team">
					<Menu.Item onSelect={rename}><Pencil />Rename</Menu.Item>
					<Menu.Item onSelect={leave}><LogOut />Leave the team…</Menu.Item>
					<Menu.Separator />
					<Menu.Item onSelect={removeTeam}><Trash />Delete the team…</Menu.Item>
				</MoreMenu>
			</div>
		{:else if team}
			<Button variant="ghost" class="mr-auto -ml-2.5 text-muted-foreground" onclick={leave}>
				Leave the team…
			</Button>
		{/if}
		<Button onclick={close}>Done</Button>
	{/snippet}
</Sheet>
