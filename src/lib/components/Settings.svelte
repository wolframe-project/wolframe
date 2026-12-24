<script lang="ts">
	import { untrack } from 'svelte';
	import Trash from '@lucide/svelte/icons/trash-2';
	import { goto } from '$app/navigation';
	import { attempt, toTrash } from '#lib/api.ts';
	import type { Workspace } from '#lib/workspace.svelte.ts';
	import Sheet from './app/Sheet.svelte';
	import { Button } from './ui/button/index.ts';
	import { Input } from './ui/input/index.ts';
	import * as Select from './ui/select/index.ts';

	let { ws, open = $bindable() }: { ws: Workspace; open: boolean } = $props();

	let title = $state('');
	$effect(() => {
		// (only then: choosing a main file also changes `info`)
		if (open) title = untrack(() => ws.info?.title ?? '');
	});
	const files = $derived(ws.files.filter((f) => f.path.endsWith('.typ')));

	async function close() {
		open = false;
		const t = title.trim();
		if (t && t !== ws.info?.title) await attempt(() => ws.setMeta({ title: t }));
	}
	async function remove() {
		open = false;
		const { id, title } = ws.info!;
		await toTrash({ id, title }, () => goto('/'));
	}
</script>

<Sheet {open} title="Document settings" {close}>
	<div class="pfields mt-3 grid gap-2.5">
		<div class="pgrid">
			<label for="title" class="text-muted-foreground">Title</label>
			<Input
				id="title"
				class="h-8.5 rounded-lg"
				disabled={ws.readOnly}
				bind:value={title}
				onkeydown={(e) => e.key === 'Enter' && !e.isComposing && close()}
			/>
		</div>
		<div class="pgrid">
			<label for="main" class="text-muted-foreground">Main file</label>
			<Select.Root
				type="single"
				disabled={ws.readOnly}
				value={ws.main}
				onValueChange={(main) => attempt(() => ws.setMeta({ main }))}
			>
				<Select.Trigger id="main" class="h-8.5 w-full rounded-lg">
					<span class="truncate">{files.find((f) => f.id === ws.main)?.path ?? 'None'}</span>
				</Select.Trigger>
				<Select.Content>
					{#each files as f (f.id)}<Select.Item value={f.id} label={f.path} />{/each}
				</Select.Content>
			</Select.Root>
		</div>
	</div>
	{#snippet buttons()}
		{#if ws.sync.role === 'owner'}
			<Button variant="ghost" class="mr-auto text-muted-foreground" onclick={remove}>
				<Trash />Delete document
			</Button>
		{/if}
		<Button onclick={close}>Done</Button>
	{/snippet}
</Sheet>
