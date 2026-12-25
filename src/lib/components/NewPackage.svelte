<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import { isName } from '#lib/package.ts';
	import Sheet from './app/Sheet.svelte';
	import { Button } from './ui/button/index.ts';
	import { Input } from './ui/input/index.ts';

	let {
		open,
		ns,
		create,
		close
	}: {
		open: boolean;
		/** What packages there are called by. */
		ns: string;
		create: (name: string, template: boolean) => void;
		close: () => void;
	} = $props();

	let value = $state('');
	let template = $state(true);
	$effect(() => {
		if (open) [value, template] = ['', true];
	});
	const name = $derived(value.trim());
	const bad = $derived(!!name && !isName(name));
	function go() {
		if (!isName(name)) return;
		create(name, template);
		close();
	}
</script>

<Sheet {open} title="New package" {close}>
	<p class="mt-1.5 text-muted-foreground">
		Functions and layouts that all your documents can import.
	</p>
	<div class="pfields mt-3">
		<div class="pgrid">
			<label for="package" class="text-muted-foreground">Name</label>
			<Input
				id="package"
				class="h-8.5 rounded-lg {bad ? 'border-destructive! ring-1 ring-destructive!' : ''}"
				autocomplete="off"
				autocapitalize="off"
				spellcheck={false}
				aria-invalid={bad}
				aria-describedby="package-hint"
				bind:value
				onkeydown={(e) => e.key === 'Enter' && !e.isComposing && go()}
			/>
			<span></span>
			<span
				id="package-hint"
				class={['min-h-4.5 text-xs', bad ? 'text-destructive' : 'text-muted-foreground']}
			>
				{#if bad}Only small letters, digits, - and _, starting with a letter
				{:else}Imported as @{ns}/{name || 'name'}:0.1.0{/if}
			</span>
		</div>
	</div>
	<label class="mt-3 flex items-center gap-2.25">
		<input type="checkbox" bind:checked={template} class="peer sr-only" />
		<span
			class="grid size-4 place-items-center rounded-[5px] border border-ring peer-checked:border-foreground peer-checked:bg-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring"
		>
			{#if template}<Check class="size-3 text-background" strokeWidth={3} />{/if}
		</span>
		With a template that “New” can start from
	</label>
	{#snippet buttons()}
		<Button variant="ghost" class="text-muted-foreground" onclick={close}>Cancel</Button>
		<Button disabled={!isName(name)} onclick={go}>Create</Button>
	{/snippet}
</Sheet>
