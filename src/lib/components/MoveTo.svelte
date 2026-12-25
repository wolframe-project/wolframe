<script lang="ts">
	// Puts a document or a folder into another folder, a document also into a team or out of it.
	import FileText from '@lucide/svelte/icons/file-text';
	import Folder from '@lucide/svelte/icons/folder';
	import Plus from '@lucide/svelte/icons/plus';
	import Users from '@lucide/svelte/icons/users';
	import { page } from '$app/state';
	import { api, attempt } from '#lib/api.ts';
	import { names } from '#lib/people.ts';
	import type { People, team as teamOf } from '#lib/server/teams.ts';
	import { MINE, type Library, type Place, type Spot } from '#lib/library.svelte.ts';
	import Note from './app/Note.svelte';
	import Picker from './app/Picker.svelte';
	import RenameField from './app/RenameField.svelte';
	import Sheet from './app/Sheet.svelte';
	import { Button } from './ui/button/index.ts';

	export type Moved = {
		kind: 'doc' | 'folder';
		id: string;
		name: string;
		from: Spot;
		/** It can go to another place, not only to another folder. */
		out: boolean;
	};
	let {
		lib,
		what,
		move,
		close
	}: {
		lib: Library;
		what: Moved | null;
		move: (what: Moved, to: Spot) => void;
		close: () => void;
	} = $props();

	const key = ({ place, folder }: Spot) => `${place} ${folder ?? ''}`;
	const spot = (k: string): Spot => {
		const [place, folder] = k.split(' ');
		return { place, folder: folder || null };
	};
	let to = $state('');
	let naming = $state(false);
	$effect(() => {
		to = what ? key(what.from) : '';
		naming = false;
	});

	type Row = { value: string; label: string; depth: number; icon?: typeof Folder };
	const below = (place: Place, parent: string | null, depth: number): Row[] =>
		lib
			.foldersIn(place, parent)
			.filter((f) => !(what?.kind === 'folder' && f.id === what.id)) // not into itself
			.flatMap((f) => [
				{ value: key({ place, folder: f.id }), label: f.name, depth },
				...below(place, f.id, depth + 1)
			]);
	const places = $derived(
		what?.out
			? [MINE, ...lib.teams.map((t) => t.id)].filter((p) => p === what.from.place || lib.mayPut(p))
			: what
				? [what.from.place]
				: []
	);
	const rows = $derived(
		places.flatMap((place): Row[] => [
			{
				value: key({ place, folder: null }),
				label: lib.placeName(place),
				depth: 0,
				icon: place === MINE ? FileText : Users
			},
			...below(place, null, 1)
		])
	);
	const target = $derived(spot(to));
	/** The team it would go into. */
	const team = $derived(
		what && target.place !== what.from.place ? lib.team(target.place) : undefined
	);

	/** Who can't open it any more once it is out of the team; null = not known yet. */
	let losing = $state.raw<{ names: string[]; shared: boolean } | null>(null);
	const out = $derived(
		what?.kind === 'doc' && what.from.place !== MINE && target.place === MINE ? what : null
	);
	$effect(() => {
		losing = null;
		if (!out) return;
		const { id, from } = out;
		void attempt(async () => {
			const [team, doc] = await Promise.all([
				api<NonNullable<ReturnType<typeof teamOf>>>('GET', `/api/team/${from.place}`),
				api<People>('GET', `/api/doc/${id}/member`)
			]);
			if (out?.id !== id) return;
			const stay = new Set([page.data.user.name, ...doc.people.map((p) => p.user)]);
			losing = {
				names: team.people.filter((p) => !stay.has(p.user)).map((p) => p.display),
				shared: doc.people.some((p) => p.user !== page.data.user.name)
			};
		});
	});

	function go() {
		if (what) move(what, target);
		close();
	}
	async function add(name: string) {
		const { place, folder } = target;
		const made = await attempt(() =>
			api<{ id: string }>('POST', '/api/folder', {
				name,
				parent: folder,
				team: lib.team(place)?.id
			})
		);
		if (!made) return;
		await lib.load();
		to = key({ place, folder: made.id });
	}
</script>

<Sheet open={!!what} title="Move “{what?.name}”" {close}>
	<Picker options={rows} bind:value={to} label="Folder" icon={Folder} take={go} />
	{#if team}
		<Note icon={Users}>
			It will belong to the team: everyone in {team.name} can open it, and only its admins can take it
			out again.
		</Note>
	{/if}
	{#if losing}
		<Note icon={Users}>
			It will belong to you{losing.shared ? '' : ' alone'}.
			{#if losing.names.length > 3}
				{losing.names[0]} and {losing.names.length - 1} others can't open it any more{losing.shared
					? '; people it is shared with still can'
					: ''}.
			{:else if losing.names.length}
				{names(losing.names)} can't open it any more{losing.shared
					? '; people it is shared with still can'
					: ''}.
			{/if}
		</Note>
	{/if}
	{#snippet buttons()}
		{#if naming}
			<RenameField
				value="New folder"
				class="h-8.5 min-w-0 flex-1 rounded-lg bg-muted px-2.5 outline-none focus:ring-2 focus:ring-ring"
				done={(name) => {
					naming = false;
					void add(name ?? 'New folder');
				}}
			/>
		{:else}
			<Button variant="ghost" class="mr-auto text-muted-foreground" onclick={() => (naming = true)}>
				<Plus />New folder
			</Button>
		{/if}
		<Button variant="ghost" class="text-muted-foreground" onclick={close}>Cancel</Button>
		<Button onclick={go} class="max-w-60">
			<span class="truncate">
				Move{what && target.place !== what.from.place ? ` to ${lib.nameOf(target)}` : ''}
			</span>
		</Button>
	{/snippet}
</Sheet>
