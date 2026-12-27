<script lang="ts">
	// The presenter's window: slide, next step, notes and time. Its data and its actions are in
	// `present.svelte.ts`, what the keys do in `talk.ts`.
	import Check from '@lucide/svelte/icons/check';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import CircleX from '@lucide/svelte/icons/circle-x';
	import LayoutGrid from '@lucide/svelte/icons/layout-grid';
	import LocateFixed from '@lucide/svelte/icons/locate-fixed';
	import Maximize from '@lucide/svelte/icons/maximize';
	import Pause from '@lucide/svelte/icons/pause';
	import PenLine from '@lucide/svelte/icons/pen-line';
	import Play from '@lucide/svelte/icons/play';
	import PresentationIcon from '@lucide/svelte/icons/presentation';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import Square from '@lucide/svelte/icons/square';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import Undo2 from '@lucide/svelte/icons/undo-2';
	import ZoomIn from '@lucide/svelte/icons/zoom-in';
	import { tick, untrack, type Component } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import FeedbackButton from '#lib/components/FeedbackButton.svelte';
	import Key from '#lib/components/talk/Key.svelte';
	import Notes from '#lib/components/talk/Notes.svelte';
	import Overview from '#lib/components/talk/Overview.svelte';
	import Projected from '#lib/components/talk/Projected.svelte';
	import Slide, { INK } from '#lib/components/talk/Slide.svelte';
	import Times from '#lib/components/talk/Times.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Menu from '#lib/components/ui/dropdown-menu/index.ts';
	import { hereIs } from '#lib/feedback.svelte.ts';
	import { mouseOn } from '#lib/mouse.ts';
	import { prefs, remember } from '#lib/prefs.svelte.ts';
	import { Present } from '#lib/present.svelte.ts';
	import { stayAwake } from '#lib/screens.ts';
	import { COLOURS } from '#lib/stage.ts';
	import { actionOf, type Action } from '#lib/talk.ts';
	import * as times from '#lib/times.ts';
	import { moment, time } from '#lib/when.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let p = $state.raw<Present>();
	const user = $derived(data.user.name);
	const id = $derived(page.params.id!);
	$effect(() => {
		const [u, i] = [user, id];
		const from = Math.max(0, (parseInt(untrack(() => page.url.hash).slice(1)) || 1) - 1);
		const now = untrack(() => new Present(u, i, from));
		p = now;
		const awake = stayAwake();
		return () => {
			awake();
			void now.close();
		};
	});
	const title = $derived(p?.info?.title ?? '');
	const deck = $derived(p?.deck);
	const refused = $derived(p?.sync.status === 'refused' && !deck);
	$effect(() => {
		if (!refused) return;
		toast("This document doesn't exist, or you have no access to it");
		void goto('/', { replaceState: true });
	});
	$effect(() =>
		hereIs({
			place: () => ({
				page: 'Presenting',
				doc: id,
				rows: [
					['Document', `“${title}”`],
					...(deck ? [['Slides', String(deck.slides.length)] as [string, string]] : [])
				]
			})
		})
	);

	/** The window was opened for this; in a tab it goes back to the document. */
	async function leave() {
		window.close();
		await new Promise((r) => setTimeout(r, 200));
		if (!window.closed) await goto(`/d/${id}`);
	}

	// ---- this window as the projector ----

	let screen = $state<HTMLElement>();
	async function presentHere() {
		p!.here = true;
		await tick();
		await screen?.requestFullscreen().catch(() => {}); // it fills the window at least
	}

	// ---- keys ----

	let overview = $state<ReturnType<typeof Overview>>();
	function key(e: KeyboardEvent) {
		if (!p?.deck || p.after || e.defaultPrevented) return;
		const at = e.target as HTMLElement;
		if (at.closest?.('input, [role=dialog], [role=alertdialog], [role=menu]')) return;
		// a button that was reached with Tab is pressed with these
		if ([' ', 'Enter'].includes(e.key) && at.closest?.('button, a')) return;
		p.touched();
		if (p.overview && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
			e.preventDefault();
			return overview?.rows(e.key === 'ArrowUp' ? -1 : 1);
		}
		const action = actionOf(e);
		if (!action) return;
		e.preventDefault();
		if (action === 'full') {
			if (document.fullscreenElement) void document.exitFullscreen();
			else void document.documentElement.requestFullscreen().catch(() => {});
		} else if (action === 'escape' && p.here && !p.frame && !p.tool && !p.typed && !p.overview)
			p.here = false;
		else p.act(action);
	}

	// ---- sizes ----

	let [width, wide, high, tall] = $state([1440, 900, 780, 780]);
	const narrow = $derived(width < 1000);
	/** Of a slide in so much room. */
	const fit = (n: number, w: number, h: number) => {
		const s = deck?.pages[n];
		return s ? Math.min(w, (Math.max(120, h) * s.width) / s.height) : w;
	};
	const LARGEST = 40;
	const size = (by: number) =>
		remember({ notesSize: Math.min(LARGEST, Math.max(12, prefs.notesSize + by)) });
	const noteless = $derived(!deck?.slides.some((s) => s.steps.some((t) => t.notes.length)));

	const left = $derived.by(() => {
		if (!p?.planned) return '';
		const rest = p.planned - Math.floor(p.total);
		return rest >= 0
			? `${times.clock(rest)} left of ${times.clock(p.planned)}`
			: `${times.clock(-rest)} over ${times.clock(p.planned)}`;
	});
	const inMinutes = (s: number | null | undefined) => (s ? String(Math.round(s / 6) / 10) : '');
	let minutes = $derived(inMinutes(p?.planned));
	function plan() {
		p!.planned = times.plannedOf(Number(minutes.replace(',', '.')));
		minutes = inMinutes(p!.planned);
	}
	/** The focus stays where the keys work. */
	const calmly = (e: MouseEvent) => e.preventDefault();

	/** A click anywhere else is the end of writing the planned length: our buttons and the slide don't
	 *  take the focus, and in the field the keys would do nothing. */
	function written(e: PointerEvent) {
		const field = document.activeElement;
		if (field instanceof HTMLInputElement && !field.closest('label')?.contains(e.target as Node))
			field.blur();
	}

	/** For the browser tests. */
	const expose = (p: Present) => (el: HTMLElement) => void Object.assign(el, { present: p });
</script>

<svelte:head><title>{title ? `Presenting ${title}` : 'Wolframe'}</title></svelte:head>
<svelte:window
	bind:innerWidth={width}
	onkeydown={key}
	onpointerdowncapture={written}
	onpointerup={() => p?.touched()}
/>
<svelte:document
	onfullscreenchange={() => {
		if (p && !document.fullscreenElement) p.here = false;
	}}
/>

{#snippet tool(
	Icon: Component,
	label: string,
	k: string,
	action: Action,
	on: boolean,
	small = false
)}
	<button
		class="flex h-9.5 items-center gap-2 rounded-[9px] px-2.75 text-[13px] font-medium outline-hidden hover:bg-background focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-primary aria-pressed:text-primary-foreground"
		title="{label} ({k})"
		aria-label={label}
		aria-pressed={on}
		onmousedown={calmly}
		onclick={() => p!.act(action)}
	>
		<Icon class={['size-4', Icon === Square && 'fill-current']} />{#if !narrow && !small}<span>
				{label}
			</span><Key>{k}</Key>{/if}
	</button>
{/snippet}
{#snippet line()}<i class="mx-1.5 h-5 w-px bg-line2"></i>{/snippet}
{#snippet number(label: string, value: string, below = '')}
	<div>
		<p class="mb-0.75 text-[12.5px] text-muted-foreground">{label}</p>
		<p class="text-[26px]/8 font-semibold tracking-[-0.01em] whitespace-nowrap">{value}</p>
		<p class="mt-0.5 h-5 text-[13px] whitespace-nowrap text-muted-foreground">{below}</p>
	</div>
{/snippet}

{#if p}
	<div data-present {@attach expose(p)} class="flex h-dvh min-h-0 flex-col">
		<header class="flex h-15 shrink-0 items-center gap-2.5 border-b px-5 text-[13px]">
			<b class="min-w-0 truncate text-sm font-semibold">{title}</b>
			{#if p.after}
				<span class="text-muted-foreground" aria-hidden="true">·</span>
				<Menu.Root>
					<Menu.Trigger>
						{#snippet child({ props })}
							<Button variant="ghost" class="px-2 text-[13px]" title="Your talks" {...props}>
								{moment(p!.after!.at)}<ChevronDown />
							</Button>
						{/snippet}
					</Menu.Trigger>
					<Menu.Content align="start" class="calm-menu max-h-100 w-75 overflow-y-auto">
						{#each p.runs ?? [] as r (r.id)}
							<Menu.Item onSelect={() => (p!.after = r)}>
								{moment(r.at)}<Menu.Shortcut>{times.clock(times.lengthOf(r))}</Menu.Shortcut>
							</Menu.Item>
						{/each}
					</Menu.Content>
				</Menu.Root>
				<span class="flex-1"></span>
				<FeedbackButton />
				<Button variant="ghost" class="text-[13px]" onclick={() => (p!.after = null)}>
					{p.runs?.length ? 'Present again' : 'Present'}
				</Button>
				<Button class="text-[13px]" onclick={leave}>Close</Button>
			{:else}
				{#if deck}
					<span class="text-muted-foreground" aria-hidden="true">·</span>
					<span class="text-sm whitespace-nowrap tabular-nums" role="status">
						Slide {p.at.slide + 1} of {deck.slides.length}{#if p.current!.steps.length > 1}<span
								class="ml-2 text-muted-foreground"
							>
								Step {p.at.step + 1} of {p.current!.steps.length}
							</span>{/if}
					</span>
				{/if}
				<span class="flex-1"></span>
				{#if p.changed && deck}
					<span class="truncate text-muted-foreground">The document has changed</span>
					<Button
						variant="outline"
						class="mr-2 text-[13px]"
						disabled={p.taking}
						onmousedown={calmly}
						onclick={() => p!.takeOver()}
					>
						Take over
					</Button>
				{/if}
				{#if p.slides === 'closed'}
					<span class="mr-1 flex items-center gap-1.5 truncate text-destructive" role="alert">
						<CircleX class="size-4 shrink-0" />The slides window is closed
					</span>
					<Button class="text-[13px]" onmousedown={calmly} onclick={() => p!.show()}>
						Open it again
					</Button>
				{:else if p.slides === 'open'}
					<span class="mr-2 flex items-center gap-1.5 truncate text-muted-foreground">
						<Check class="size-4 shrink-0" />The slides are shown
					</span>
				{:else if p.begun}
					<Button
						variant="outline"
						class="text-[13px]"
						onmousedown={calmly}
						onclick={() => p!.show()}
					>
						<PresentationIcon />Open the slides
					</Button>
				{/if}
				{#if p.overview}
					<Button
						variant="outline"
						class="text-[13px]"
						onmousedown={calmly}
						onclick={() => p!.act('overview')}
					>
						Back to the slide<Key>O</Key>
					</Button>
				{:else if p.begun}
					<Button
						variant="outline"
						class="text-[13px]"
						onmousedown={calmly}
						onclick={() => p!.end()}
					>
						End
					</Button>
				{:else}
					{#if p.runs?.length && deck}
						<Button
							variant="ghost"
							class="text-[13px] text-muted-foreground"
							onclick={() => (p!.after = p!.runs![0])}
						>
							Earlier talks
						</Button>
					{/if}
					<FeedbackButton />
					<Button variant="outline" class="text-[13px]" onclick={leave}>Close</Button>
				{/if}
			{/if}
		</header>

		{#if !deck}
			<p
				class="grid flex-1 place-items-center bg-(--ground) text-sm text-muted-foreground"
				role="status"
			>
				{#if p.empty}
					There are no slides yet. The document has an error, or no pages.
				{:else if p.made}
					Slide pictures are being made, {p.made[0]} of {p.made[1]}
				{:else}
					The document is being opened
				{/if}
			</p>
		{:else if p.after}
			{#key p.after}<Times {p} />{/key}
		{:else if p.overview && !p.here}
			<Overview {p} bind:this={overview} />
		{:else}
			{const now = $derived(deck.pages[p.step!.page])}
			{const next = $derived(p.next ? deck.slides[p.next.slide].steps[p.next.step].page : null)}
			<main
				class={[
					'grid min-h-0 flex-1 gap-5 bg-(--ground) p-5',
					narrow ? 'grid-cols-[minmax(0,1fr)_290px]' : 'grid-cols-[minmax(0,1fr)_minmax(340px,32%)]'
				]}
			>
				<div class="flex min-h-0 min-w-0 flex-col" bind:clientWidth={wide} bind:clientHeight={high}>
					<div class="relative" style:width="{fit(p.step!.page, wide, high - 180)}px">
						<div
							data-current
							{@attach mouseOn((what, at) => p!.mouse(what, at))}
							class={[
								'touch-none',
								p.tool === 'pointer'
									? 'cursor-none'
									: p.tool === 'pen'
										? 'cursor-crosshair'
										: p.tool === 'magnifier' && (p.frame ? 'cursor-move' : 'cursor-zoom-in')
							]}
						>
							<Slide
								page={now}
								images={deck.images}
								label="Slide {p.at.slide + 1}: {p.current!.title}"
								strokes={p.drawing}
								pointer={p.pointer}
								class="rounded-[3px] shadow-[0_1px_3px_rgb(0_0_0/0.18)]"
							>
								{#if p.frame}
									<span
										data-frame
										class="pointer-events-none absolute shadow-[0_0_0_2000px_rgb(0_0_0/0.38)] outline-2 outline-[#171717]"
										style:left="{p.frame.x * 100}%"
										style:top="{p.frame.y * 100}%"
										style:width="{p.frame.size * 100}%"
										style:height="{p.frame.size * 100}%"
									></span>
								{/if}
								{#if p.black}<span class="absolute inset-0 bg-black/66"></span>{/if}
							</Slide>
						</div>
						{#if p.typed || p.black}
							<div
								role="status"
								class={[
									'absolute left-1/2 z-3 flex -translate-x-1/2 items-center gap-2.5 rounded-xl bg-[#171717] px-4 py-2.5 text-sm font-medium whitespace-nowrap text-white shadow-[0_0_0_1px_rgb(255_255_255/0.16),0_10px_30px_rgb(0_0_0/0.3)]',
									p.typed ? 'bottom-7' : 'top-[44%]'
								]}
							>
								{#if p.typed}
									{const to = $derived(deck.slides[Number(p.typed) - 1])}
									Go to <b class="text-[22px] font-semibold tabular-nums">{p.typed}</b>
									<span class="max-w-80 truncate opacity-75">
										{to ? to.title : 'There is no such slide'}
									</span>
									{#if to}<kbd
											class="rounded-[5px] bg-white/18 px-1.75 font-sans text-xs/5 font-semibold"
										>
											Enter
										</kbd>{/if}
								{:else}
									The projector is black
									<button
										class="h-7.5 rounded-[7px] bg-white px-3 text-[13px] font-medium text-[#111]"
										onmousedown={calmly}
										onclick={() => p!.act('black')}
									>
										Show the slide
									</button>
								{/if}
							</div>
						{/if}
					</div>
					<div
						role="toolbar"
						aria-label="Slides"
						class="mt-3 flex h-10 shrink-0 items-center gap-0.5"
					>
						<Button
							variant="outline"
							class="h-9.5 w-10.5 rounded-[9px]"
							title="Back (←)"
							aria-label="Back"
							onmousedown={calmly}
							onclick={() => p!.act('back')}
						>
							<ChevronLeft />
						</Button>
						<Button
							variant="outline"
							class="ml-1.5 h-9.5 w-10.5 rounded-[9px]"
							title="Forward (→)"
							aria-label="Forward"
							onmousedown={calmly}
							onclick={() => p!.act('forward')}
						>
							<ChevronRight />
						</Button>
						{@render line()}
						{@render tool(LayoutGrid, 'Overview', 'O', 'overview', p.overview, p.tool === 'pen')}
						{@render tool(Square, 'Black', 'B', 'black', p.black, p.tool === 'pen')}
						{@render line()}
						{@render tool(
							LocateFixed,
							'Pointer',
							'L',
							'pointer',
							p.tool === 'pointer',
							p.tool === 'pen'
						)}
						{@render tool(PenLine, 'Draw', 'D', 'pen', p.tool === 'pen')}
						{@render tool(
							ZoomIn,
							'Magnify',
							'M',
							'magnifier',
							p.tool === 'magnifier',
							p.tool === 'pen'
						)}
						{#if p.tool === 'pen'}
							<span
								role="group"
								aria-label="Colour of the pen"
								class="ml-1 flex items-center gap-1"
							>
								{#each COLOURS as c (c)}
									<button
										class="grid h-9.5 w-8.5 place-items-center rounded-[9px] outline-hidden focus-visible:ring-2 focus-visible:ring-ring aria-pressed:shadow-[inset_0_0_0_2px_var(--foreground)]"
										title={c[0].toUpperCase() + c.slice(1)}
										aria-label={c[0].toUpperCase() + c.slice(1)}
										aria-pressed={p.colour === c}
										onmousedown={calmly}
										onclick={() => (p!.colour = c)}
									>
										<span
											class="size-4.5 rounded-full ring-1 ring-black/20"
											style:background={INK[c]}
										></span>
									</button>
								{/each}
							</span>
							{@render tool(Undo2, 'Take back the last stroke', 'Ctrl+Z', 'undo', false, true)}
							{@render tool(Trash2, 'Wipe the slide', 'E', 'wipe', false, true)}
						{/if}
					</div>

					<div class="mt-auto border-t border-line2 pt-4">
						{#if p.begun}
							<div class="flex flex-wrap items-end gap-x-9 gap-y-2 tabular-nums" data-times>
								<div>
									<p class="mb-0.75 text-[12.5px] text-muted-foreground">
										{p.running ? 'Time' : 'Paused'}
									</p>
									<p
										class="text-[52px]/13.5 font-semibold tracking-[-0.03em] max-lg:text-[40px]/10.5"
									>
										{times.clock(p.total)}
									</p>
									<p class="mt-0.5 h-5 text-[13px] whitespace-nowrap text-muted-foreground">
										{left}
									</p>
								</div>
								{@render number('This slide', times.clock(p.onThis))}
								{@render number('Clock', time(new Date(p.now).toISOString()))}
								<span class="flex-1"></span>
								<Button
									variant="outline"
									class="h-10 rounded-[9px] px-4"
									title="P"
									onmousedown={calmly}
									onclick={() => p!.act('pause')}
								>
									{#if p.running}<Pause />Pause{:else}<Play />Go on{/if}
								</Button>
								<Button
									variant="ghost"
									class="size-10 text-muted-foreground"
									title="Reset the time (R)"
									aria-label="Reset the time"
									onmousedown={calmly}
									onclick={() => p!.act('reset')}
								>
									<RotateCcw />
								</Button>
							</div>
						{:else}
							<div class="flex flex-wrap items-end gap-3.5">
								{#if p.slides !== 'open'}
									<Button
										class="h-10 rounded-[9px] px-4"
										onmousedown={calmly}
										onclick={() => p!.show()}
									>
										<PresentationIcon />Open the slides
									</Button>
									<Button
										variant="outline"
										class="h-10 rounded-[9px] px-4"
										title="In this window, without notes"
										onmousedown={calmly}
										onclick={presentHere}
									>
										<Maximize />Present here
									</Button>
								{/if}
								<span class="flex-1"></span>
								<label class="block text-[12.5px] text-muted-foreground">
									Planned length
									<span
										class="mt-1.25 flex h-10 items-center gap-1.5 rounded-[9px] border border-line2 bg-background px-2.75 text-sm text-foreground focus-within:ring-2 focus-within:ring-ring"
									>
										<input
											bind:value={minutes}
											inputmode="decimal"
											aria-label="Planned length in minutes"
											class="w-9 bg-transparent text-right outline-none"
											onchange={plan}
											onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
										/>minutes
									</span>
								</label>
								<Button
									variant="outline"
									class="h-10 rounded-[9px] px-4"
									onmousedown={calmly}
									onclick={() => p!.act('start')}
								>
									<Play />Start the time<Key>S</Key>
								</Button>
							</div>
						{/if}
					</div>
				</div>

				<div class="flex min-h-0 min-w-0 flex-col" bind:clientHeight={tall}>
					<h2
						class="flex h-7 shrink-0 items-center text-[12.5px] font-medium text-muted-foreground"
					>
						{!p.next ? 'Next' : p.next.slide === p.at.slide ? 'Next step' : 'Next slide'}
					</h2>
					<div class="shrink-0" style:max-width="{fit(next ?? p.step!.page, 9999, tall * 0.42)}px">
						{#if next !== null}
							<Slide
								page={deck.pages[next]}
								images={deck.images}
								label="Next: {deck.slides[p.next!.slide].title}"
								class="rounded-[3px] shadow-[0_1px_3px_rgb(0_0_0/0.18)]"
							/>
						{:else}
							<div
								class="grid place-content-center rounded-[3px] bg-foreground/7 text-sm text-muted-foreground"
								style:aspect-ratio="{now.width} / {now.height}"
							>
								This is the last slide
							</div>
						{/if}
					</div>
					<section aria-label="Notes" class="mt-3.5 flex min-h-0 flex-1 flex-col">
						<div
							class="flex h-7 shrink-0 items-center text-[12.5px] font-medium text-muted-foreground"
						>
							<h2 class="flex-1">Notes</h2>
							{#each [['Smaller', -2, 'text-xs'], ['Larger', 2, 'text-base']] as const as [label, by, c] (by)}
								<button
									class={[
										'grid h-7 w-7.5 place-items-center rounded-[7px] font-semibold outline-hidden hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
										c
									]}
									title={label}
									aria-label={label}
									onmousedown={calmly}
									onclick={() => size(by)}
								>
									A
								</button>
							{/each}
						</div>
						{#key p.at.slide}
							<div
								data-notes
								class="min-h-0 flex-1 overflow-y-auto leading-normal text-pretty"
								style:font-size="{narrow ? prefs.notesSize * 0.8 : prefs.notesSize}px"
							>
								{#if p.step!.notes.length}
									<Notes blocks={p.step!.notes} />
								{:else if noteless}
									<div class="text-[15px]/[1.55] text-muted-foreground">
										<p class="mb-[0.6em]">
											This document has no notes. To write one, open the document and choose “Insert
											a speaker note” in quick open, or write on the slide:
										</p>
										<code class="rounded bg-background px-1.25 py-px font-mono text-[0.88em]">
											{deck.note}
										</code>
									</div>
								{:else}
									<p class="text-[15px]/[1.55] text-muted-foreground">No notes for this slide.</p>
								{/if}
							</div>
						{/key}
					</section>
				</div>
			</main>
		{/if}

		{#if p.here && deck}
			<div bind:this={screen} class="fixed inset-0 z-50 bg-black" data-here>
				{#if p.overview}
					<div class="flex h-full"><Overview {p} bind:this={overview} /></div>
				{:else}
					<Projected
						page={deck.pages[p.step!.page]}
						images={deck.images}
						strokes={p.drawing}
						pointer={p.pointer}
						part={p.frame}
						black={p.black}
						tool={p.tool}
						quiet
						mouse={(what, at) => p!.mouse(what, at, true)}
					/>
				{/if}
			</div>
		{/if}
	</div>
{/if}
