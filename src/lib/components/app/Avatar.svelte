<script lang="ts">
	// Somebody's initials; with a colour where cursors have the same one.
	let { name, color, small = false }: { name: string; color?: number; small?: boolean } = $props();
	const initials = $derived(
		name
			.split(/[\s._-]+/)
			.filter(Boolean)
			.map((w) => [...w][0].toUpperCase())
			.filter((_, i, all) => i === 0 || i === all.length - 1)
			.join('')
	);
</script>

<span
	title={name}
	class={[
		'grid shrink-0 place-items-center rounded-full font-semibold',
		small ? 'size-5 text-[9px]' : 'size-6.5 text-[11px]',
		color !== undefined ? 'text-background' : small ? 'bg-border' : 'bg-muted'
	]}
	style={color === undefined ? undefined : `background: var(--person-${color})`}
>
	{initials}
</span>
