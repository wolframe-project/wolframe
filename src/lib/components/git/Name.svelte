<script lang="ts">
	// The name and the address that the user's commits have.
	import { api, attempt, Failed } from '#lib/api.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import Say from './Say.svelte';

	let { close }: { close: () => void } = $props();
	let me = $state<{ name: string; email: string } | null>(null);
	let wrong = $state('');
	$effect(() => {
		void attempt(async () => (me = await api('GET', '/api/git/me')));
	});
	async function save(e: SubmitEvent) {
		e.preventDefault();
		try {
			await api('PUT', '/api/git/me', me);
			close();
		} catch (e) {
			if (!(e instanceof Failed)) throw e;
			wrong = e.message;
		}
	}
	const FIELD =
		'mt-1.5 block h-9.5 w-full rounded-[9px] border border-input bg-background px-2.75 font-normal outline-none focus:border-ring focus:ring-2 focus:ring-ring/35';
</script>

<form class="p-5" onsubmit={save}>
	<Dialog.Title class="text-[15px] leading-5 font-semibold">Name for commits</Dialog.Title>
	<p class="mt-1.5 mb-3.5 leading-[1.55] text-muted-foreground">
		Everybody who can see the repository sees both. The address doesn’t have to be real; GitHub
		shows your picture only if it knows it.
	</p>
	{#if me}
		<label class="mb-3 block font-medium">
			Name<input class={FIELD} autocomplete="name" bind:value={me.name} />
		</label>
		<label class="block font-medium">
			E-mail address<input class={FIELD} autocomplete="email" bind:value={me.email} />
		</label>
	{/if}
	{#if wrong}<Say bad class="mt-3">{wrong}</Say>{/if}
	<div class="mt-5 flex justify-end gap-2">
		<Button variant="ghost" class="text-[13px] text-muted-foreground" onclick={close}>
			Cancel
		</Button>
		<Button type="submit" class="text-[13px]" disabled={!me}>Save</Button>
	</div>
</form>
