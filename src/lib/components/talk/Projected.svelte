<script lang="ts">
	// What everybody sees: a slide in the middle of a black window, as large as it can be.
	import type { Images, Sheet } from '#lib/drawn.ts';
	import { mouseOn } from '#lib/mouse.ts';
	import type { Frame, Mouse, Point, Stroke } from '#lib/stage.ts';
	import type { Tool } from '#lib/talk.ts';
	import Slide from './Slide.svelte';

	let {
		page,
		images,
		strokes,
		pointer,
		part,
		black,
		tool,
		quiet,
		mouse
	}: {
		page: Sheet | null;
		images: Images;
		strokes: Stroke[];
		pointer: Point | null;
		part: Frame | null;
		black: boolean;
		tool: Tool | null;
		/** Nobody needs the mouse there: it goes out of the way when it rests. */
		quiet: boolean;
		mouse: (what: Mouse, at: Point) => void;
	} = $props();

	let [w, h] = $state([0, 0]);
	const ratio = $derived(page ? page.width / page.height : 16 / 9);
	const width = $derived(Math.min(w, h * ratio));

	let still = $state(false);
	let resting: ReturnType<typeof setTimeout> | undefined;
	function moved() {
		still = false;
		clearTimeout(resting);
		resting = setTimeout(() => (still = true), 2000);
	}
	$effect(() => () => clearTimeout(resting));
	const cursor = $derived(
		black || tool === 'pointer' || (quiet && still && !tool)
			? 'cursor-none'
			: tool === 'pen'
				? 'cursor-crosshair'
				: tool === 'magnifier'
					? part
						? 'cursor-grab'
						: 'cursor-zoom-in'
					: 'cursor-default'
	);
</script>

<svelte:window onpointermove={moved} />

<div
	bind:clientWidth={w}
	bind:clientHeight={h}
	class={['grid size-full place-items-center overflow-hidden bg-black select-none', cursor]}
>
	{#if page}
		<div
			{@attach mouseOn((what, at) => mouse(what, at))}
			class={['touch-none', black && 'invisible']}
			style:width="{width}px"
		>
			<Slide {page} {images} {strokes} {pointer} {part} />
		</div>
	{/if}
</div>
