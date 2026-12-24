<script lang="ts">
	import { page } from '$app/state';
	import { untrack } from 'svelte';
	import Editor from '#lib/components/Editor.svelte';
	import Preview from '#lib/components/Preview.svelte';
	import Problems from '#lib/components/Problems.svelte';
	import { Workspace } from '#lib/workspace.svelte.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let ws = $state.raw<Workspace>();
	$effect(() => {
		const { user } = data;
		const id = page.params.id!;
		const w = untrack(() => new Workspace(user.name, id));
		ws = w;
		return () => void w.close();
	});
	$effect(() => {
		if (ws?.sync.ready) untrack(() => ws!.start());
	});
	/** For the browser tests. */
	const expose = (w: Workspace) => (el: HTMLElement) => void Object.assign(el, { workspace: w });
</script>

{#if ws}
	<div data-workspace {@attach expose(ws)} class="flex h-dvh min-h-0">
		<main class="flex min-w-0 flex-1 flex-col">
			<div class="min-h-0 flex-1"><Editor {ws} /></div>
			<Problems {ws} />
		</main>
		<div class="w-2/5 border-l"><Preview {ws} /></div>
	</div>
{/if}
