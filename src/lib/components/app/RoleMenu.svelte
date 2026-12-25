<script lang="ts" module>
	export type Choice<R extends string> = { value: R; label: string; hint?: string };
</script>

<script lang="ts" generics="R extends string">
	// A role with the others to choose from, and taking somebody out.
	import Check from '@lucide/svelte/icons/check';
	import X from '@lucide/svelte/icons/x';
	import * as Menu from '#lib/components/ui/dropdown-menu/index.ts';
	import MoreMenu from './MoreMenu.svelte';

	let {
		value,
		roles,
		label,
		choose,
		remove,
		removeLabel = 'Remove',
		filled = false
	}: {
		value: R;
		roles: Choice<R>[];
		label: string;
		choose: (role: R) => void;
		remove?: () => void;
		removeLabel?: string;
		filled?: boolean;
	} = $props();
</script>

<MoreMenu
	title={label}
	label="{label}: {roles.find((r) => r.value === value)?.label}"
	text={roles.find((r) => r.value === value)?.label}
	class={filled ? 'bg-muted font-normal' : 'font-normal text-muted-foreground'}
>
	{#each roles as r (r.value)}
		<Menu.Item onSelect={() => r.value !== value && choose(r.value)} class="py-1.5">
			<span class="flex-1">
				{r.label}
				{#if r.hint}<small class="block text-xs text-muted-foreground">{r.hint}</small>{/if}
			</span>
			<Check class={r.value === value ? '' : 'invisible'} />
		</Menu.Item>
	{/each}
	{#if remove}
		<Menu.Separator />
		<Menu.Item onSelect={remove}><X />{removeLabel}</Menu.Item>
	{/if}
</MoreMenu>
