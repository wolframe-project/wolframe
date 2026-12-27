<script lang="ts">
	// After the talk, or for one from before: how long each slide took, beside earlier talks. Every slide
	// is a piece of one line, as wide as it was long.
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Copy from '@lucide/svelte/icons/copy';
	import LayoutGrid from '@lucide/svelte/icons/layout-grid';
	import TextAlignStart from '@lucide/svelte/icons/text-align-start';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import { toast } from 'svelte-sonner';
	import { attempt, count } from '#lib/api.ts';
	import { choose } from '#lib/choice.svelte.ts';
	import type { Present } from '#lib/present.svelte.ts';
	import { prefs, remember } from '#lib/prefs.svelte.ts';
	import * as times from '#lib/times.ts';
	import { dayOf, moment } from '#lib/when.ts';
	import { Button } from '../ui/button/index.ts';
	import Slide from './Slide.svelte';

	let { p }: { p: Present } = $props();

	const run = $derived(p.after!);
	const seconds = $derived(run.slides.map((s) => s.seconds));
	const total = $derived(times.lengthOf(run));
	const earlier = $derived((p.runs ?? []).filter((r) => r.at < run.at));
	/** With one, its times are the average as well. */
	const with_ = $derived(
		!earlier.length
			? 'nothing'
			: earlier.length < 2 && prefs.compare === 'average'
				? 'last'
				: prefs.compare
	);
	const was = $derived(
		with_ === 'nothing' ? null : times.before(run, with_ === 'last' ? earlier.slice(0, 1) : earlier)
	);
	const other = $derived(
		with_ === 'last' ? moment(earlier[0].at) : `Average of ${count(earlier.length, 'talk')}`
	);

	const titleOf = (i: number) => run.slides[i].title || `Slide ${i + 1}`;
	/** Its picture today, if the slide is still there. */
	const places = $derived(
		times.match(
			p.deck!.titles,
			run.slides.map((s) => s.title)
		)
	);
	const pageOf = (i: number) => {
		const slide = p.deck!.slides[places[i]];
		return slide ? p.deck!.pages[slide.steps.at(-1)!.page] : null;
	};

	const parts = $derived(was && times.differences(run, was));
	const longest = $derived(times.longest(run));
	let chosen = $state(-1);
	const at = $derived(
		chosen >= 0 && chosen < run.slides.length
			? chosen
			: (parts?.longer[0] ?? parts?.faster[0] ?? longest[0] ?? 0)
	);
	const seen = $derived(seconds.flatMap((s, i) => (s > 0 ? i : [])));
	const move = (by: 1 | -1) => {
		const next = by > 0 ? seen.find((i) => i > at) : seen.findLast((i) => i < at);
		if (next !== undefined) chosen = next;
	};
	let grid = $state(false);

	const minutes = (s: number) => (s % 60 ? times.clock(s) : count(s / 60, 'minute'));
	const NEAR = 5;
	const says = $derived.by(() => {
		const out: string[] = [];
		if (run.planned) {
			const by = total - run.planned;
			const plan = `the ${minutes(run.planned)} you planned`;
			out.push(
				Math.abs(by) < NEAR
					? `As long as ${plan}`
					: `${times.clock(Math.abs(by))} ${by > 0 ? 'over' : 'under'} ${plan}`
			);
		}
		if (was) {
			const by = total - was.seconds;
			const than = with_ === 'last' ? 'last time' : 'your average';
			out.push(
				Math.abs(by) < NEAR
					? `as long as ${than}`
					: `${times.clock(Math.abs(by))} ${by > 0 ? 'longer' : 'shorter'} than ${than}`
			);
		}
		const text = out.join(', and ');
		return text ? `${text[0].toUpperCase()}${text.slice(1)}.` : moment(run.at);
	});

	// ---- the line ----

	const span = $derived(Math.max(total, was?.seconds ?? 0, run.planned ?? 0) * 1.05);
	const tick = $derived([1, 2, 5, 10, 15, 30, 60, 120].find((m) => span / 60 / m <= 8) ?? 240);
	const ticks = $derived(
		Array.from({ length: Math.floor(span / 60 / tick) + 1 }, (_, i) => i * tick)
	);
	const share = (s: number) => `${(s / span) * 100}%`;
	type Piece = { slide: number; from: number; long: number };
	const line = (all: (number | null)[]) => {
		let from = 0;
		return all.flatMap((s, slide): Piece[] => {
			if (!s) return [];
			from += s;
			return [{ slide, from: from - s, long: s }];
		});
	};
	let wide = $state(1000);
	const most = $derived(Math.max(...seconds, ...(was?.slides.map((s) => s ?? 0) ?? []), 1));

	const copy = () =>
		attempt(async () => {
			const rows = run.slides.map((s, i) => [i + 1, s.title, times.clock(s.seconds)].join('\t'));
			await navigator.clipboard.writeText(
				[...rows, ['', 'Total', times.clock(total)].join('\t')].join('\n')
			);
			toast('Copied, a table takes it cell by cell');
		});
	async function remove() {
		const answer = await choose(
			'Delete the times of this talk?',
			[{ value: 'delete', label: 'Delete', destructive: true }],
			`${moment(run.at)}, ${times.clock(total)}. This can't be undone.`
		);
		if (answer) await p.remove(run);
	}
	function key(e: KeyboardEvent) {
		if (e.metaKey || e.ctrlKey || e.altKey || grid) return;
		if (document.querySelector('[role=dialog], [role=alertdialog], [role=menu]')) return;
		if (e.key === 'ArrowLeft') move(-1);
		else if (e.key === 'ArrowRight') move(1);
		else return;
		e.preventDefault();
	}
</script>

<svelte:window onkeydown={key} />

{#snippet entry(i: number)}
	<button
		class="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-[10px] px-2 py-1.75 text-left outline-hidden hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-muted"
		aria-pressed={i === at}
		onclick={() => (chosen = i)}
	>
		<Slide page={pageOf(i)} class="w-23 shrink-0 rounded-xs ring-1 ring-line2" />
		<span class="min-w-0 flex-1">
			<b class="block truncate text-[13.5px] font-medium">{titleOf(i)}</b>
			<small class="block text-[12.5px] text-muted-foreground tabular-nums">
				{was?.slides[i] == null
					? times.clock(seconds[i])
					: `${times.clock(seconds[i])} instead of ${times.clock(was.slides[i])}`}
			</small>
		</span>
	</button>
{/snippet}
{#snippet list(title: string, all: number[])}
	<div class="min-w-0">
		<h3 class="mb-2 text-[13px] font-medium text-muted-foreground">{title}</h3>
		{#each all as i (i)}{@render entry(i)}{:else}
			<p class="text-[13px] text-muted-foreground">No slide</p>
		{/each}
	</div>
{/snippet}
{#snippet band(all: (number | null)[], main: boolean)}
	<div class={['relative', main ? 'mb-4.5 h-19' : 'mb-2 h-7']}>
		{#each line(all) as { slide, from, long } (slide)}
			<button
				class={[
					'absolute inset-y-0 overflow-hidden rounded text-center text-xs font-medium outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
					slide === at
						? main
							? 'bg-primary text-primary-foreground'
							: 'bg-foreground/45'
						: main
							? 'bg-foreground/15 hover:bg-foreground/22'
							: 'bg-foreground/9 hover:bg-foreground/16'
				]}
				style:left={share(from)}
				style:width="max(2px, calc({share(long)} - 2px))"
				tabindex={main ? 0 : -1}
				title="{slide + 1}  {titleOf(slide)}  {times.clock(long)}"
				aria-label="{slide + 1}, {titleOf(slide)}: {times.clock(long)}"
				aria-pressed={slide === at}
				onclick={() => (chosen = slide)}
			>
				{#if main && (long / span) * wide > (slide > 8 ? 17 : 11)}{slide + 1}{/if}
			</button>
		{/each}
		{#if !main && was?.gone}
			<span
				class="absolute inset-y-0 rounded border border-dashed border-line2"
				style:left={share(was.seconds - was.gone)}
				style:width="calc({share(was.gone)} - 2px)"
				title="Slides that aren't there any more  {times.clock(was.gone)}"
			></span>
		{/if}
	</div>
{/snippet}

<main class="min-h-0 flex-1 overflow-y-auto bg-(--ground) px-10 py-7.5 max-lg:px-5">
	<div class="mx-auto max-w-300">
		<div class="flex flex-wrap items-end gap-4">
			<div class="flex-1">
				<h1 class="text-6xl/15 font-semibold tracking-[-0.035em]">{times.clock(total)}</h1>
				<p class="mt-2 text-base text-muted-foreground">{says}</p>
			</div>
			{#if earlier.length}
				<div
					role="group"
					aria-label="Compare with"
					class="flex gap-0.5 rounded-[10px] bg-foreground/8 p-0.75"
				>
					{#each [['last', 'Last talk'], ['average', 'Average'], ['nothing', 'Nothing']] as const as [value, label] (value)}
						{#if value !== 'average' || earlier.length > 1}
							<button
								class="h-8 rounded-lg px-3.5 text-[13px] font-medium text-muted-foreground outline-hidden focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-[0_1px_2px_rgb(0_0_0/0.14)]"
								aria-pressed={with_ === value}
								onclick={() => remember({ compare: value })}
							>
								{label}
							</button>
						{/if}
					{/each}
				</div>
			{/if}
		</div>

		{#if grid}
			<div
				class="mt-5.5 grid grid-cols-[repeat(auto-fill,minmax(130px,1fr))] gap-x-3.5 gap-y-4.5"
				role="list"
				aria-label="Time for each slide"
			>
				{#each run.slides as s, i (i)}
					<div role="listitem" class="min-w-0">
						<Slide page={pageOf(i)} class="rounded-[3px] shadow-[0_1px_3px_rgb(0_0_0/0.18)]" />
						<div class="mt-1.75 flex gap-1.5 text-[12.5px]">
							<b class="font-semibold">{i + 1}</b><span class="truncate">{s.title}</span>
						</div>
						<div class="relative mt-1.75 mb-1.25 h-1.5 rounded-r-[3px] bg-foreground/8">
							<i
								class="absolute inset-y-0 left-0 rounded-r-[3px] bg-foreground/80"
								style:width="{(s.seconds / most) * 100}%"
							></i>
							{#if was?.slides[i] != null}
								<i
									class="absolute -inset-y-0.75 w-0.5 bg-foreground shadow-[0_0_0_1.5px_var(--ground)]"
									style:left="{(was.slides[i] / most) * 100}%"
								></i>
							{/if}
						</div>
						<div
							class="flex items-baseline gap-1.75 text-[12.5px] whitespace-nowrap text-muted-foreground tabular-nums"
						>
							<b class="text-sm font-semibold text-foreground">{times.clock(s.seconds)}</b>
							{#if was?.slides[i] != null}
								<span>{with_ === 'last' ? 'before' : 'usually'} {times.clock(was.slides[i])}</span>
							{/if}
						</div>
					</div>
				{/each}
			</div>
		{:else}
			<section
				aria-label="Time for each slide"
				class="mt-6.5 rounded-2xl bg-background px-6 pt-5 pb-3.5"
			>
				<div class="relative" bind:clientWidth={wide}>
					<p class="mb-1.75 flex gap-2 text-[13px] text-muted-foreground">
						This talk <b class="font-semibold text-foreground tabular-nums">{times.clock(total)}</b>
					</p>
					{@render band(seconds, true)}
					{#if was}
						<p class="mb-1.75 flex gap-2 text-[13px] text-muted-foreground">
							{other}
							<b class="font-semibold text-foreground tabular-nums">{times.clock(was.seconds)}</b>
						</p>
						{@render band(was.slides, false)}
					{/if}
					<div
						class="relative h-5 border-t border-line2 text-xs text-muted-foreground tabular-nums"
						aria-hidden="true"
					>
						{#each ticks as m, i (m)}
							<span class={['absolute top-1', i && '-translate-x-1/2']} style:left={share(m * 60)}>
								{m}{i === ticks.length - 1 ? ' min' : ''}
							</span>
						{/each}
					</div>
					{#if run.planned}
						<div
							class="pointer-events-none absolute top-5.5 bottom-5 border-l-[1.5px] border-dashed border-foreground"
							style:left={share(run.planned)}
						>
							<span
								class="absolute -top-5.5 left-0 -translate-x-1/2 bg-background px-1.5 text-[13px] font-medium"
							>
								Planned
							</span>
						</div>
					{/if}
				</div>
			</section>
			<div class="mt-4 grid grid-cols-2 gap-4 max-lg:grid-cols-1">
				<section
					aria-label="Slide {at + 1}"
					class="grid grid-cols-[minmax(0,320px)_minmax(150px,1fr)] items-center gap-6 rounded-2xl bg-background px-6 py-5"
				>
					<Slide
						page={pageOf(at)}
						images={p.deck!.images}
						class="rounded-[3px] ring-1 ring-line2"
					/>
					<div class="min-w-0">
						<p class="text-[13px] text-muted-foreground">Slide {at + 1}</p>
						<h2 class="mt-0.5 mb-4 line-clamp-3 text-xl/tight font-semibold tracking-[-0.01em]">
							{titleOf(at)}
						</h2>
						<div
							class="flex flex-wrap gap-x-7 gap-y-2 text-[13px] text-muted-foreground tabular-nums"
						>
							<span>
								<b class="block text-[28px]/8.5 font-semibold tracking-[-0.02em] text-foreground">
									{times.clock(seconds[at])}
								</b>this time
							</span>
							{#if was?.slides[at] != null}
								<span>
									<b class="block text-[28px]/8.5 font-medium tracking-[-0.02em]">
										{times.clock(was.slides[at])}
									</b>{with_ === 'last' ? `on ${dayOf(earlier[0].at)}` : 'on average'}
								</span>
							{/if}
						</div>
						<div class="mt-4.5 flex gap-1.5">
							<Button
								variant="outline"
								class="h-8 w-9"
								aria-label="Slide before"
								disabled={at === seen[0]}
								onclick={() => move(-1)}
							>
								<ChevronLeft />
							</Button>
							<Button
								variant="outline"
								class="h-8 w-9"
								aria-label="Next slide"
								disabled={at === seen.at(-1)}
								onclick={() => move(1)}
							>
								<ChevronRight />
							</Button>
						</div>
					</div>
				</section>
				<section class="grid grid-cols-2 content-start gap-5 rounded-2xl bg-background px-6 py-5">
					{#if parts}
						{@render list('Took longer', parts.longer)}
						{@render list('Went faster', parts.faster)}
					{:else}
						{@render list('Longest', longest.slice(0, 3))}
						<div class="min-w-0 pt-7">
							{#each longest.slice(3) as i (i)}{@render entry(i)}{/each}
						</div>
					{/if}
				</section>
			</div>
		{/if}

		<div class="mt-4.5 flex flex-wrap items-center gap-2 text-[13px]">
			<Button variant="outline" class="text-[13px]" onclick={() => (grid = !grid)}>
				{#if grid}<TextAlignStart />One line{:else}<LayoutGrid />All slides{/if}
			</Button>
			<Button variant="outline" class="text-[13px]" onclick={copy}><Copy />Copy the times</Button>
			<Button variant="ghost" class="text-[13px] text-muted-foreground" onclick={remove}>
				<Trash2 />Delete this talk…
			</Button>
			<span class="flex-1"></span>
			<span class="text-muted-foreground">Only you can see your talks.</span>
		</div>
	</div>
</main>
