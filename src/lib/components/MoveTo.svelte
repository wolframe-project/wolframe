<script lang="ts">
	// Puts a document or a folder into another folder.
	import Folder from '@lucide/svelte/icons/folder';
	import Plus from '@lucide/svelte/icons/plus';
	import { api, attempt } from '#lib/api.ts';
	import type { Library } from '#lib/library.svelte.ts';
	import Picker from './app/Picker.svelte';
	import RenameField from './app/RenameField.svelte';
	import Sheet from './app/Sheet.svelte';
	import { Button } from './ui/button/index.ts';

	export type Moved = { kind: 'doc' | 'folder'; id: string; name: string; from: string | null };
	let {
		lib,
		what,
		move,
		close
	}: {
		lib: Library;
		what: Moved | null;
		move: (what: Moved, to: string | null) => void;
		close: () => void;
	} = $props();

	let to = $state<string | null>(null);
	let naming = $state(false);
	$effect(() => {
		to = what?.from ?? null;
		naming = false;
	});

	type Row = { value: string | null; label: string; depth: number };
	const below = (parent: string | null, depth: number): Row[] =>
		lib
			.foldersIn(parent)
			.filter((f) => !(what?.kind === 'folder' && f.id === what.id)) // not into itself
			.flatMap((f) => [{ value: f.id, label: f.name, depth }, ...below(f.id, depth + 1)]);
	const rows = $derived([{ value: null, label: 'Documents', depth: 0 }, ...below(null, 1)]);

	function go() {
		if (what) move(what, to);
		close();
	}
	async function add(name: string) {
		const made = await attempt(() =>
			api<{ id: string }>('POST', '/api/folder', { name, parent: to })
		);
		if (!made) return;
		await lib.load();
		to = made.id;
	}
</script>

<Sheet open={!!what} title="Move “{what?.name}”" {close}>
	<Picker options={rows} bind:value={to} label="Folder" icon={Folder} take={go} />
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
		<Button onclick={go}>Move</Button>
	{/snippet}
</Sheet>
