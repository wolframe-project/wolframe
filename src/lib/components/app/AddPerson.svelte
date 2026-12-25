<script lang="ts" generics="R extends string">
	// Adds somebody by their user name; who has been here before is suggested.
	import { page } from '$app/state';
	import { api } from '#lib/api.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Avatar from './Avatar.svelte';
	import RoleMenu, { type Choice } from './RoleMenu.svelte';

	let {
		roles,
		role: first,
		there,
		add
	}: {
		roles: Choice<R>[];
		/** Chosen at the start. */
		role: R;
		/** The user names that are in the list already. */
		there: string[];
		/** False: it was refused, the name stays. */
		add: (user: string, role: R) => Promise<boolean>;
	} = $props();

	// svelte-ignore state_referenced_locally (only what it starts with)
	let role = $state(first);
	let value = $state('');
	let chosen = $state(-1);
	let closed = $state(false);
	let busy = $state(false);
	let known = $state.raw<{ name: string; display: string }[]>([]);
	$effect(() => {
		api<typeof known>('GET', '/api/users').then(
			(all) => (known = all),
			() => {} // then nobody is suggested
		);
	});
	const name = $derived(value.trim());
	const found = $derived.by(() => {
		const q = name.toLowerCase();
		if (!q || closed) return [];
		return known
			.filter((u) => u.name !== page.data.user.name && !there.includes(u.name))
			.filter((u) => [u.name, ...u.display.split(/\s+/)].some((s) => s.toLowerCase().startsWith(q)))
			.slice(0, 6);
	});
	function take(user: string) {
		value = user;
		closed = true;
	}
	async function go() {
		if (!name || busy) return;
		busy = true;
		if (await add(name, role)) value = '';
		busy = false;
	}
	function key(e: KeyboardEvent) {
		if (e.isComposing) return;
		if (e.key === 'Enter') {
			if (found[chosen]) take(found[chosen].name);
			else void go();
		} else if (e.key === 'ArrowDown') chosen = Math.min(found.length - 1, chosen + 1);
		else if (e.key === 'ArrowUp') chosen = Math.max(-1, chosen - 1);
		else if (e.key === 'Escape' && found.length) {
			closed = true;
			e.stopPropagation(); // the dialog stays
		} else return;
		e.preventDefault();
	}
</script>

<div class="relative mt-3.5 flex gap-2">
	<input
		aria-label="User name"
		placeholder="User name"
		role="combobox"
		aria-expanded={found.length > 0}
		aria-controls="suggested"
		aria-activedescendant={found[chosen] ? `suggested-${chosen}` : undefined}
		autocomplete="off"
		autocapitalize="off"
		spellcheck={false}
		class="h-8.5 min-w-0 flex-1 rounded-lg bg-muted px-2.5 outline-none focus:ring-[1.5px] focus:ring-ring"
		bind:value
		oninput={() => ((closed = false), (chosen = -1))}
		onblur={() => (closed = true)}
		onkeydown={key}
	/>
	<RoleMenu value={role} {roles} label="Role" filled choose={(r) => (role = r)} />
	<Button class="h-8.5" disabled={!name || busy} onclick={go}>Add</Button>
	{#if found.length}
		<div
			id="suggested"
			role="listbox"
			aria-label="People"
			class="calm-menu absolute top-10 left-0 z-10 w-69 bg-popover"
		>
			{#each found as u, i (u.name)}
				<button
					role="option"
					id="suggested-{i}"
					tabindex="-1"
					aria-selected={i === chosen}
					class="flex min-h-10.5 w-full items-center gap-2.5 rounded-[7px] px-2.5 text-left hover:bg-muted aria-selected:bg-muted"
					onpointerdown={(e) => (e.preventDefault(), take(u.name))}
				>
					<Avatar name={u.display} />
					<span class="min-w-0">
						<span class="block truncate">{u.display}</span>
						<small class="block truncate text-xs text-muted-foreground">{u.name}</small>
					</span>
				</button>
			{/each}
		</div>
	{/if}
</div>
