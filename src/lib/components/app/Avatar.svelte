<script lang="ts">
	// Somebody's initials; with a colour where cursors have the same one.
	let { name, color }: { name: string; color?: number } = $props();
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
		'grid size-6.5 shrink-0 place-items-center rounded-full text-[11px] font-semibold',
		color === undefined ? 'bg-muted' : 'text-background'
	]}
	style={color === undefined ? undefined : `background: var(--person-${color})`}
>
	{initials}
</span>
