<script lang="ts">
	import { api, attempt, Failed } from '#lib/api.ts';
	import { asName, isName } from '#lib/package.ts';
	import Sheet from './app/Sheet.svelte';
	import { Button } from './ui/button/index.ts';
	import { Input } from './ui/input/index.ts';

	let { open, made, close }: { open: boolean; made: (id: string) => void; close: () => void } =
		$props();

	let name = $state('');
	/** What its packages are called by, as soon as it was typed; follows the name until then. */
	let typed = $state<string | null>(null);
	let refused = $state('');
	let busy = $state(false);
	$effect(() => {
		if (open) [name, typed, refused] = ['', null, ''];
	});
	const ns = $derived(typed?.trim() ?? asName(name));
	const wrong = $derived(
		refused ||
			(ns && !isName(ns) ? 'Only small letters, digits, - and _, starting with a letter' : '')
	);
	const ready = $derived(!!name.trim() && isName(ns) && !refused && !busy);
	async function go() {
		if (!ready) return;
		busy = true;
		await attempt(async () => {
			try {
				made((await api<{ id: string }>('POST', '/api/team', { name, ns })).id);
				close();
			} catch (e) {
				if (!(e instanceof Failed && e.status === 409)) throw e;
				refused = e.message;
			}
		});
		busy = false;
	}
	const enter = (e: KeyboardEvent) => e.key === 'Enter' && !e.isComposing && go();
</script>

<Sheet {open} title="New team" {close}>
	<p class="mt-1.5 text-muted-foreground">People who have documents and packages together.</p>
	<div class="pfields mt-3 grid gap-2.5">
		<div class="pgrid">
			<label for="team" class="text-muted-foreground">Name</label>
			<Input
				id="team"
				class="h-8.5 rounded-lg"
				autocomplete="off"
				bind:value={name}
				oninput={() => typed === null && (refused = '')}
				onkeydown={enter}
			/>
		</div>
		<div class="pgrid">
			<label for="team-ns" class="text-muted-foreground">Packages</label>
			<Input
				id="team-ns"
				class="h-8.5 rounded-lg {wrong ? 'border-destructive! ring-1 ring-destructive!' : ''}"
				autocomplete="off"
				autocapitalize="off"
				spellcheck={false}
				aria-invalid={!!wrong}
				aria-describedby="team-hint"
				bind:value={() => ns, (v) => ((typed = v), (refused = ''))}
				onkeydown={enter}
			/>
			<span></span>
			<span
				id="team-hint"
				class={['min-h-4.5 text-xs', wrong ? 'text-destructive' : 'text-muted-foreground']}
			>
				{wrong || `Imported as @${ns || 'name'}/…. This name can't be changed later.`}
			</span>
		</div>
	</div>
	{#snippet buttons()}
		<Button variant="ghost" class="text-muted-foreground" onclick={close}>Cancel</Button>
		<Button disabled={!ready} onclick={go}>Create</Button>
	{/snippet}
</Sheet>
