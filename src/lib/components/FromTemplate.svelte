<script lang="ts">
	// A new document from the template in one of our own packages.
	import type { OwnPackage } from '#lib/server/own.ts';
	import Sheet from './app/Sheet.svelte';
	import Thumb from './app/Thumb.svelte';
	import { Button } from './ui/button/index.ts';

	let {
		packages,
		create,
		newPackage,
		close
	}: {
		/** Null: closed. */
		packages: OwnPackage[] | null;
		create: (spec: string) => void;
		newPackage: () => void;
		close: () => void;
	} = $props();

	const key = (p: OwnPackage) => `${p.ns}/${p.name}`;
	/** Of each package the newest release that has a template, else what isn't released yet. */
	const all = $derived.by(() => {
		const by = new Map<string, OwnPackage>();
		for (const p of packages ?? [])
			if (
				p.template &&
				!p.trashed &&
				(!by.has(key(p)) || (p.released && !by.get(key(p))!.released))
			)
				by.set(key(p), p);
		return [...by.values()];
	});
	const spec = (p: OwnPackage) => `${key(p)}:${p.version}`;
	let picked = $state('');
	const chosen = $derived(all.some((p) => spec(p) === picked) ? picked : all[0] && spec(all[0]));
	function go() {
		if (!chosen) return;
		create(chosen);
		close();
	}
</script>

<Sheet open={!!packages} title="From a template" {close} wide={all.length > 0}>
	{#if all.length}
		<div
			role="radiogroup"
			aria-label="Template"
			class="-mx-1 mt-2.5 grid max-h-[60vh] grid-cols-2 gap-2.5 overflow-auto p-1 sm:grid-cols-3"
		>
			{#each all as p (key(p))}
				<label
					ondblclick={go}
					class="block rounded-[10px] p-2 has-checked:bg-muted has-checked:ring-[1.5px] has-checked:ring-ring"
				>
					<input
						type="radio"
						name="template"
						value={spec(p)}
						class="sr-only"
						checked={chosen === spec(p)}
						onchange={() => (picked = spec(p))}
						onkeydown={(e) => e.key === 'Enter' && go()}
					/>
					<Thumb doc={{ id: p.doc ?? '', picture: p.picture }} class="h-44 rounded-[7px] border" />
					<b class="mt-2 block truncate font-medium">
						{p.name}
						{p.version}{p.released ? '' : ', not released'}
					</b>
					<small class="mt-px block text-xs text-muted-foreground">{p.description}</small>
				</label>
			{/each}
		</div>
	{:else}
		<p class="mt-1.5 text-muted-foreground">
			No package has a template yet. “New package” can make one with a template.
		</p>
	{/if}
	{#snippet buttons()}
		<Button variant="ghost" class="text-muted-foreground" onclick={close}>Cancel</Button>
		{#if all.length}<Button onclick={go}>Create</Button>
		{:else}
			<Button
				onclick={() => {
					close();
					newPackage();
				}}
			>
				New package…
			</Button>
		{/if}
	{/snippet}
</Sheet>
