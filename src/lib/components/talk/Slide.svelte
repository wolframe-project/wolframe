<script lang="ts" module>
	export const INK = { red: '#e5342b', blue: '#1e6fd9', yellow: '#ffcf24' };
</script>

<script lang="ts">
	// One page of the slides. In a shadow root of its own, as in `Page.svelte`; among many as a small
	// picture. What is drawn and pointed at lies over it, in shares of the slide.
	import type { Snippet } from 'svelte';
	import type { Images, Sheet } from '#lib/drawn.ts';
	import { pathOf, type Frame, type Point, type Stroke } from '#lib/stage.ts';

	let {
		page,
		images,
		label = '',
		strokes = [],
		pointer = null,
		part = null,
		class: className = '',
		children
	}: {
		page: (Sheet & { small?: string | null }) | null;
		/** Those of its pages; without them it is drawn as a thumbnail. */
		images?: Images;
		label?: string;
		strokes?: Stroke[];
		pointer?: Point | null;
		/** Only this fills it. */
		part?: Frame | null;
		class?: string;
		children?: Snippet;
	} = $props();

	const svg = $derived(page?.svg);
	/** The new page takes the place of the old one when all of it can be painted: nothing flashes. */
	const drawn = (svg: string | undefined, images: Images) => (host: HTMLElement) => {
		if (svg === undefined) return;
		const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
		const next = images.draw({ svg, width: 0, height: 0 });
		let late = false;
		void next.ready.then(() => {
			if (late) return;
			next.page.setAttribute('style', 'display: block; width: 100%; height: 100%');
			root.replaceChildren(next.page);
			host.dataset.drawn = String((Number(host.dataset.drawn) || 0) + 1);
		});
		return () => (late = true);
	};
	const view = $derived(part ?? { x: 0, y: 0, size: 1 });
	const share = (n: number) => `${n * 100}%`;
</script>

<div
	role="img"
	aria-label={label}
	data-slide
	class={['relative overflow-hidden bg-white', className]}
	style:aspect-ratio="{page?.width ?? 16} / {page?.height ?? 9}"
	style:container-type="inline-size"
>
	<div
		class="absolute"
		style:left={share(-view.x / view.size)}
		style:top={share(-view.y / view.size)}
		style:width={share(1 / view.size)}
		style:height={share(1 / view.size)}
	>
		{#if images}
			<div {@attach drawn(svg, images)} class="size-full select-none"></div>
		{:else if page?.small}
			<img src={page.small} alt="" loading="lazy" draggable="false" class="block size-full" />
		{/if}
		{#if strokes.length}
			<svg
				viewBox="0 0 1000 1000"
				preserveAspectRatio="none"
				aria-hidden="true"
				class="absolute inset-0 size-full overflow-visible fill-none"
				style:stroke-width="{0.5 / view.size}cqw"
				stroke-linecap="round"
				stroke-linejoin="round"
			>
				{#each strokes as s, i (i)}
					<path d={pathOf(s.points)} stroke={INK[s.colour]} vector-effect="non-scaling-stroke" />
				{/each}
			</svg>
		{/if}
		{#if pointer}
			<span
				data-pointer
				class="pointer-events-none absolute size-[1.8cqw] -translate-1/2 rounded-full bg-[#ff2a1f] shadow-[0_0_0_0.45cqw_rgb(255_42_31/0.28)]"
				style:left={share(pointer[0])}
				style:top={share(pointer[1])}
			></span>
		{/if}
	</div>
	{@render children?.()}
</div>
