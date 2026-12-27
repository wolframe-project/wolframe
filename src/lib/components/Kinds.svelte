<script lang="ts" generics="T extends string">
	// A few choices side by side, one of them is chosen.
	import type { Snippet } from 'svelte';

	let {
		label,
		all,
		value,
		choose,
		wide = false,
		disabled = false,
		more
	}: {
		label: string;
		all: readonly T[];
		value: T;
		choose: (v: T) => void;
		wide?: boolean;
		disabled?: boolean;
		more?: Snippet<[T]>;
	} = $props();
</script>

<div
	role="group"
	aria-label={label}
	class={['flex gap-0.5 rounded-[9px] bg-muted p-0.75', !wide && 'w-max']}
>
	{#each all as v (v)}
		<button
			type="button"
			aria-pressed={v === value}
			{disabled}
			class={[
				'flex h-7 items-center justify-center gap-1.75 rounded-[7px] px-3.5 font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-[0_1px_2px_rgb(0_0_0/0.12)]',
				wide && 'flex-1'
			]}
			onclick={() => choose(v)}
		>
			{v}{@render more?.(v)}
		</button>
	{/each}
</div>
