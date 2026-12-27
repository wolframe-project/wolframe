<script lang="ts">
	// A short way through the editor: a card at each place marked with `data-tour`. It changes nothing,
	// and leaves out what isn't on the screen.
	import { Dialog } from 'bits-ui';
	import { untrack } from 'svelte';
	import { page } from '$app/state';
	import { keyText } from '#lib/keys.ts';
	import { Button } from './ui/button/index.ts';

	let {
		role,
		close,
		back
	}: {
		/** What somebody can do here decides what they are told. */
		role: 'owner' | 'write' | 'read';
		close: () => void;
		/** Puts the focus where it was. */
		back: () => void;
	} = $props();

	/** `…` are keys. `write`: for who can write but isn't the owner, `read`: who can only read. */
	const STOPS: { at: string; title: string; text: string; write?: string; read?: string }[] = [
		{
			at: 'files',
			title: 'Files and tabs',
			text: 'All files of the document are on the left, the open ones above the text. `Mod+P` finds any file, heading or command by a few letters.'
		},
		{
			at: 'source',
			title: 'Here you write',
			text: 'A right click on an error, a marked word or a table shows what can be done there. `Mod+.` repairs the error at the cursor.',
			read: 'What the pages are made of. Rest the pointer on a function to see what it does, `Mod+click` goes to where it is defined.'
		},
		{
			at: 'pages',
			title: 'The finished pages',
			text: 'They follow while you write. A click on a page goes to its place in the text, `Mod+J` from the text to the page.'
		},
		{
			at: 'outline',
			title: 'The way through long documents',
			text: 'All headings of all files, with the number of words. `Mod+Shift+F` finds something in every file.'
		},
		{
			at: 'share',
			title: 'Write together',
			text: 'Give somebody the document, to write or only to read. You see each other’s cursors, and nothing gets lost when two write at once.',
			write:
				'Who has this document, and who can add people. You see each other’s cursors, and nothing gets lost when two write at once.',
			read: 'Who has this document, and who can give you more rights.'
		},
		{
			at: 'more',
			title: 'Earlier versions, and more',
			text: '“History” shows every earlier version and brings it back. Copies, a ZIP with everything and the settings are here, too.',
			read: 'Copies, a ZIP with everything and the look of the app are here.'
		},
		{
			at: 'help',
			title: 'And here is the rest',
			text: `Everything with its keys, to look up at any time, also with \`F1\`.${page.data.feedback ? ' Beside it you can tell us what is wrong or missing.' : ''}`
		}
	];
	type Box = { left: number; top: number; width: number; height: number };
	const [GAP, EDGE, WIDTH] = [14, 12, 330];

	function boxOf(at: string): Box | null {
		const all = [...document.querySelectorAll(`[data-tour~="${at}"]`)]
			.map((e) => e.getBoundingClientRect())
			.filter((r) => r.width && r.height);
		if (!all.length) return null;
		const [left, top] = [Math.min(...all.map((r) => r.left)), Math.min(...all.map((r) => r.top))];
		const right = Math.max(...all.map((r) => r.right));
		return { left, top, width: right - left, height: Math.max(...all.map((r) => r.bottom)) - top };
	}
	const stops = STOPS.filter((s) => boxOf(s.at));
	let n = $state(0);
	const stop = $derived(stops[n]);
	const last = $derived(n === stops.length - 1);

	let box = $state.raw<Box | null>(null);
	let height = $state(0);
	const measure = () => (box = boxOf(stop.at));
	$effect(() => {
		void stop;
		untrack(measure);
		// a pane that is still being filled, or another width of the window
		const watch = new ResizeObserver(measure);
		for (const e of document.querySelectorAll(`[data-tour~="${stop.at}"]`)) watch.observe(e);
		return () => watch.disconnect();
	});
	/** Beside the place, where there is room; else in its middle. */
	const spot = $derived.by(() => {
		if (!box) return { left: innerWidth / 2 - WIDTH / 2, top: innerHeight / 3 };
		const { left, top, width, height: h } = box;
		const within = (v: number, size: number, all: number) =>
			Math.max(EDGE, Math.min(v, all - size - EDGE));
		const y = within(top + Math.min(48, h / 4), height, innerHeight);
		if (left + width + GAP + WIDTH + EDGE < innerWidth)
			return h < 60
				? { left: within(left, WIDTH, innerWidth), top: top + h + GAP }
				: { left: left + width + GAP, top: y };
		if (h < 60)
			return { left: within(left + width - WIDTH, WIDTH, innerWidth), top: top + h + GAP };
		if (left - GAP - WIDTH > EDGE) return { left: left - GAP - WIDTH, top: y };
		return {
			left: within(left + width / 2 - WIDTH / 2, WIDTH, innerWidth),
			top: within(top + h / 2 - height / 2, height, innerHeight)
		};
	});
</script>

<svelte:window onresize={measure} />

{#if stop}
	<Dialog.Root bind:open={() => true, (o) => !o && close()}>
		<Dialog.Portal>
			<Dialog.Overlay class="fixed inset-0 z-32" />
			{#if box}
				<div
					data-tour-light
					class="pointer-events-none fixed z-32 rounded-[9px] shadow-[0_0_0_2px_var(--foreground),0_0_0_6px_color-mix(in_srgb,var(--background)_60%,transparent),0_0_0_200vmax_rgb(0_0_0/0.34)]"
					style="left: {box.left + 4}px; top: {box.top + 4}px; width: {box.width -
						8}px; height: {box.height - 8}px"
				></div>
			{/if}
			<Dialog.Content
				interactOutsideBehavior="ignore"
				class="fixed z-33 w-82.5 rounded-[13px] bg-popover px-4 pt-3.75 pb-3 text-[13px] leading-normal shadow-panel ring-1 ring-border outline-none"
				style="left: {spot.left}px; top: {spot.top}px"
				onkeydown={(e: KeyboardEvent) => {
					if (e.key === 'ArrowRight' && !last) n++;
					else if (e.key === 'ArrowLeft' && n) n--;
				}}
				onOpenAutoFocus={(e: Event) => {
					e.preventDefault();
					document.querySelector<HTMLElement>('[data-tour-next]')?.focus();
				}}
				onCloseAutoFocus={(e: Event) => {
					e.preventDefault();
					back();
				}}
			>
				<div bind:clientHeight={() => height, (h) => (height = h + 27)}>
					<Dialog.Title class="mb-1 text-sm font-semibold">{stop.title}</Dialog.Title>
					<Dialog.Description class="text-muted-foreground">
						{#each ((role !== 'owner' && stop[role]) || stop.text).split('`') as p, k (k)}{#if k % 2}<kbd
									class="rounded-[5px] bg-muted px-1.5 py-px font-sans text-[11.5px] font-medium whitespace-nowrap text-foreground"
								>
									{keyText(p)}
								</kbd>{:else}{p}{/if}{/each}
					</Dialog.Description>
					<div class="mt-3 flex items-center gap-1.5">
						<span class="mr-auto text-xs text-muted-foreground">{n + 1} of {stops.length}</span>
						{#if n}
							<Button variant="ghost" class="h-7.5 text-[13px]" onclick={() => n--}>Back</Button>
						{:else}
							<Button variant="ghost" class="h-7.5 text-[13px]" onclick={close}>Stop</Button>
						{/if}
						<Button data-tour-next class="h-7.5 text-[13px]" onclick={() => (last ? close() : n++)}>
							{last ? 'Done' : 'Next'}
						</Button>
					</div>
				</div>
			</Dialog.Content>
		</Dialog.Portal>
	</Dialog.Root>
{/if}
