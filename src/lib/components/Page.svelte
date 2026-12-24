<script lang="ts">
	// One page of the preview. In a shadow root of its own: the ids inside of a page's SVG would
	// otherwise be found by the others.
	import type { Compiler } from '#lib/core/client.svelte.ts';
	import { parse, patch } from '#lib/patch.ts';

	let {
		compiler,
		index,
		hash,
		near,
		dark
	}: {
		compiler: Compiler;
		index: number;
		hash: string;
		/** In view, or next to it: only then it is drawn. */
		near: boolean;
		dark: boolean;
	} = $props();

	const CSS = `svg { display: block; width: 100%; height: 100%; user-select: none }
		:host([data-dark]) svg { filter: invert(0.89) hue-rotate(180deg) }
		:host([data-dark]) image { filter: invert(1) hue-rotate(180deg) }`;

	let host: HTMLElement;
	let root: ShadowRoot;
	let drawn = $state('');
	let busy = false;

	$effect(() => {
		root = host.attachShadow({ mode: 'open' });
		root.innerHTML = `<style>${CSS}</style>`;
	});
	$effect(() => {
		if (!near) {
			root.querySelector('svg')?.remove();
			drawn = '';
		} else if (hash !== drawn) void draw();
	});
	async function draw() {
		if (busy) return;
		busy = true;
		while (near && host?.isConnected && hash !== drawn) {
			const wanted = hash;
			const svg = await compiler.svg(index);
			if (!near || !host?.isConnected) break;
			// a new worker has nothing yet: what is there stays, and is drawn with the next compile
			if (svg === null) break;
			const next = parse(svg);
			const now = root.querySelector('svg');
			if (now) patch(now, next);
			else root.append(next);
			drawn = wanted;
		}
		busy = false;
	}
</script>

<div
	bind:this={host}
	data-page={index}
	data-late={near && hash !== drawn ? '' : undefined}
	data-dark={dark ? '' : undefined}
	class="h-full w-full bg-white data-dark:bg-[#1c1c1c]"
></div>
