<script lang="ts">
	import { untrack } from 'svelte';
	import Page from './Page.svelte';
	import type { Workspace } from '#lib/workspace.svelte.ts';

	import { Button } from './ui/button/index.ts';

	let { ws, dark = false }: { ws: Workspace; dark?: boolean } = $props();

	const GAP = 16;
	const TOP = 18;
	const SIDE = 24;

	let box: HTMLElement;
	let width = $state(0);
	let height = $state(0);
	let top = $state(0);
	/** Pixels per pt; null = as wide as the pane. */
	let zoom = $state<number | null>(null);

	const compiler = $derived(ws.compiler);
	const pages = $derived(compiler?.pages ?? []);
	const widest = $derived(Math.max(1, ...pages.map((p) => p.width)));
	const scale = $derived(zoom ?? Math.max(0.1, (width - 2 * SIDE) / widest));
	const tops = $derived.by(() => {
		let y = TOP;
		return pages.map((p) => {
			const at = y;
			y += p.height * scale + GAP;
			return at;
		});
	});
	const at = (y: number) =>
		Math.max(
			0,
			tops.findLastIndex((t) => t <= y)
		);
	const first = $derived(at(top));
	const last = $derived(at(top + height));
	/** The page most of the view shows. */
	const current = $derived(at(top + height / 2));
	const old = $derived(!!pages.length && !!compiler?.problems.some((p) => p.severity === 'error'));

	function setZoom(to: number | null) {
		const middle = (top + height / 2) / scale;
		zoom = to && Math.min(8, Math.max(0.2, to));
		requestAnimationFrame(() => (box.scrollTop = middle * scale - height / 2));
	}
	const percent = $derived(Math.round((scale / (96 / 72)) * 100));

	$effect(() => {
		const places = ws.place;
		if (!places) return;
		untrack(() => {
			// the same source can be in several places: the one closest to what is shown
			const far = (p: number) => Math.abs(p - current);
			const p = places.reduce((a, b) => (far(b.page) < far(a.page) ? b : a));
			if (tops[p.page] === undefined) return;
			box.scrollTo({ top: tops[p.page] + p.y * scale - height / 3 });
		});
	});

	async function click(e: MouseEvent, page: number) {
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const jump = await compiler?.fromClick(
			page,
			(e.clientX - r.left) / scale,
			(e.clientY - r.top) / scale
		);
		if (!jump) return;
		if ('file' in jump) ws.goto(jump.file.path, jump.file.pos);
		else if ('place' in jump) ws.place = [jump.place];
		else if (/^(https?|mailto):/i.test(jump.url))
			window.open(jump.url, '_blank', 'noopener,noreferrer');
	}
</script>

<section class="relative h-full min-w-0 bg-(--ground)" aria-label="Preview">
	<div
		bind:this={box}
		bind:clientWidth={width}
		bind:clientHeight={height}
		onscroll={() => (top = box.scrollTop)}
		class="h-full overflow-auto"
	>
		<div
			class="flex w-max min-w-full flex-col items-center"
			style="gap: {GAP}px; padding: {TOP}px {SIDE}px 72px"
		>
			{#each pages as p, i (i)}
				<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions
				     (Ctrl/Cmd+J is the way for the keyboard) -->
				<div
					class="shrink-0 shadow-[0_1px_3px_rgb(0_0_0/0.16)]"
					style="width: {p.width * scale}px; height: {p.height * scale}px"
					onclick={(e) => click(e, i)}
				>
					<Page
						compiler={compiler!}
						index={i}
						hash={p.hash}
						near={i >= first - 1 && i <= last + 1}
						{dark}
					/>
				</div>
			{/each}
		</div>
	</div>
	{#if compiler?.failure}
		<div class="pill top-3 flex items-center gap-2.5 p-1 pl-3">
			The preview stopped after several crashes
			<Button size="sm" onclick={() => compiler.restart()}>Start again</Button>
		</div>
	{:else if !pages.length && (!compiler || compiler.busy)}
		<div class="pill top-3 px-3 py-1.5">Preparing the preview…</div>
	{:else if old}
		<div class="pill top-3 px-3 py-1.5">Showing the last version without errors</div>
	{/if}
	{#if pages.length}
		<div class="pill bottom-4 flex h-9 items-center px-1.5">
			<span class="px-2.5 text-muted-foreground tabular-nums">{current + 1} / {pages.length}</span>
			<i class="h-4 w-px bg-line2"></i>
			<button class="zoom" aria-label="Smaller" onclick={() => setZoom(scale / 1.2)}>−</button>
			<button class="zoom" title="Fit width" onclick={() => setZoom(null)}>
				{zoom === null ? 'Fit width' : `${percent} %`}
			</button>
			<button class="zoom" aria-label="Larger" onclick={() => setZoom(scale * 1.2)}>+</button>
		</div>
	{/if}
</section>

<style>
	.pill {
		position: absolute;
		left: 50%;
		translate: -50% 0;
		border-radius: 10px;
		background: var(--popover);
		box-shadow:
			0 0 0 1px var(--border),
			0 6px 18px rgb(0 0 0 / 0.12);
		font-size: 12.5px;
		white-space: nowrap;
	}
	.zoom {
		display: grid;
		place-items: center;
		height: 28px;
		min-width: 28px;
		padding: 0 8px;
		border-radius: 6px;
	}
	.zoom:hover {
		background: var(--muted);
	}
</style>
