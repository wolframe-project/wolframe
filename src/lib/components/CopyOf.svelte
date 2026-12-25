<script lang="ts">
	// Chooses a document: to start a new one as its copy, or to move it somewhere.
	import FileText from '@lucide/svelte/icons/file-text';
	import Search from '@lucide/svelte/icons/search';
	import type { Library } from '#lib/library.svelte.ts';
	import type { DocInfo } from '#lib/server/docs.ts';
	import Picker from './app/Picker.svelte';
	import Sheet from './app/Sheet.svelte';
	import { Button } from './ui/button/index.ts';

	let {
		lib,
		open,
		title = 'Copy of a document',
		label = 'Create',
		among,
		create,
		close
	}: {
		lib: Library;
		open: boolean;
		title?: string;
		/** Of the button. */
		label?: string;
		/** Only these. */
		among?: (d: DocInfo) => boolean;
		create: (id: string) => void;
		close: () => void;
	} = $props();

	let q = $state('');
	let chosen = $state<string>();
	const found = $derived(
		lib.here
			.filter((d) => !among || among(d))
			.filter((d) => d.title.toLowerCase().includes(q.trim().toLowerCase()))
			.map((d) => ({ value: d.id, label: d.title }))
	);
	const id = $derived(found.some((f) => f.value === chosen) ? chosen : found[0]?.value);
	$effect(() => {
		if (open) [q, chosen] = ['', undefined];
	});
	function go() {
		if (!id) return;
		create(id);
		close();
	}
</script>

<Sheet {open} {title} {close}>
	<label
		class="mt-3 flex h-8.5 items-center gap-2.25 rounded-[10px] bg-muted px-3 text-muted-foreground"
	>
		<Search class="size-4" />
		<input
			aria-label="Search"
			placeholder="Search titles"
			class="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
			bind:value={q}
			onkeydown={(e) => e.key === 'Enter' && go()}
		/>
	</label>
	<Picker
		options={found}
		bind:value={() => id, (v) => (chosen = v)}
		label="Document"
		icon={FileText}
		take={go}
	/>
	{#snippet buttons()}
		<Button variant="ghost" class="text-muted-foreground" onclick={close}>Cancel</Button>
		<Button disabled={!id} onclick={go}>{label}</Button>
	{/snippet}
</Sheet>
