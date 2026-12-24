<script lang="ts">
	// The line between two panes, to be dragged.
	let {
		label,
		value,
		min,
		max,
		side,
		change
	}: {
		label: string;
		/** Width of the pane, in pixels. */
		value: number;
		min: number;
		max: number;
		/** Where the pane is. */
		side: 'left' | 'right';
		change: (width: number) => void;
	} = $props();

	let from: { x: number; value: number } | null = null;
	const sign = $derived(side === 'left' ? 1 : -1);
	const set = (v: number) => change(Math.round(Math.max(min, Math.min(max, v))));
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions
     (a separator that can be moved is a control) -->
<div
	role="separator"
	aria-label={label}
	aria-orientation="vertical"
	aria-valuenow={value}
	aria-valuemin={min}
	aria-valuemax={max}
	tabindex="0"
	class="relative z-2 -mx-1 w-2 shrink-0 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:left-1 after:w-px after:bg-border hover:after:bg-ring focus-visible:after:w-0.5 focus-visible:after:bg-ring"
	onpointerdown={(e) => {
		if (e.button) return;
		e.currentTarget.setPointerCapture(e.pointerId);
		from = { x: e.clientX, value };
	}}
	onpointermove={(e) => from && set(from.value + sign * (e.clientX - from.x))}
	onpointerup={() => (from = null)}
	onpointercancel={() => (from = null)}
	onkeydown={(e) => {
		const by = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
		if (!by) return;
		e.preventDefault();
		set(value + sign * by);
	}}
></div>
