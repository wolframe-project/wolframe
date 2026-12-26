<script lang="ts" module>
	type Way = 'Hex' | 'RGB' | 'HSV';
	/** Stays as it was chosen last. */
	let way = $state<Way>('Hex');
</script>

<script lang="ts">
	// Another colour for one in the text. Every change is in the text at once.
	import { untrack } from 'svelte';
	import { hex, NAMES, parse, toHsv, toRgb, written, type Hsv } from '#lib/colour.ts';
	import { edits } from '#lib/edits.ts';
	import { choosing, type Picked } from '#lib/editor/colours.ts';
	import { placeOf, spotAt, type Spot } from '#lib/editor/spot.ts';
	import type { Workspace } from '#lib/workspace.svelte.ts';
	import * as Popover from './ui/popover/index.ts';

	let { ws, picked, close }: { ws: Workspace; picked: Picked; close: () => void } = $props();

	const first = untrack(() => picked);
	const anchor = { getBoundingClientRect: () => new DOMRect(first.x, first.y, 11, 0) };
	const { view, file, compiler } = untrack(() => ws);
	const shared = file!.text!;
	const undo = untrack(() => ws.undoOf(shared, file!.id));
	const before = shared.toString().slice(first.from, first.to);
	/** What is there now, and where. */
	let text = before;
	let spot: Spot = spotAt(shared, first.from, first.to);
	let changed = false;
	let free: string[] = [];
	const WAYS: Way[] = ['Hex', 'RGB', 'HSV'];

	let hsv = $state.raw<Hsv>(toHsv(parse(first.hex)!));
	const rgb = $derived(toRgb(hsv));
	const now = $derived(hex(rgb));
	const solid = $derived(hex({ ...rgb, a: 1 }));

	$effect(() => {
		undo.stopCapturing();
		view!.dispatch({ effects: choosing.of(first.from) });
		void compiler!
			.steady(() => compiler!.colourNames('/' + file!.path))
			.then((names) => (free = names ?? []));
		return () => {
			clearTimeout(timer);
			if (waiting !== null) write(waiting);
			undo.stopCapturing();
			if (ws.file?.text === shared) view!.dispatch({ effects: choosing.of(null) });
		};
	});
	// another file, or no longer allowed to write
	$effect(() => {
		if (ws.file?.text !== shared || ws.readOnly) close();
	});

	let waiting: string | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;
	/** Dragging makes more of them than anybody could see. */
	function put(to: string) {
		const quiet = waiting === null;
		waiting = to;
		if (quiet)
			timer = setTimeout(() => {
				if (waiting !== null) write(waiting);
			}, 40);
	}
	function write(to: string) {
		waiting = null;
		if (to === text) return;
		if (ws.file?.text !== shared || ws.readOnly) return;
		const { from, to: end } = placeOf(ws.sync.doc, spot);
		// somebody else has changed it
		if (view!.state.sliceDoc(from, end) !== text) return close();
		// (all of it is one step)
		if (changed) undo.lastChange = Date.now();
		changed = true;
		view!.dispatch({ changes: edits(text, to, from), userEvent: 'input.colour' });
		text = to;
		spot = spotAt(shared, from, from + to.length);
	}
	function choose(to: Partial<Hsv>) {
		hsv = { ...hsv, ...to };
		put(written(now, free));
	}
	const name = (colour: string) => choose({ ...toHsv(parse(colour)!, hsv), a: hsv.a });
	function back() {
		hsv = toHsv(parse(first.hex)!, hsv);
		put(before);
	}

	// ---- the fields ----

	const limit = (n: number, most: number) => Math.min(most, Math.max(0, n));
	const num = (n: number) => String(Math.round(n));
	type Field = { label: string; value: string; unit?: string; take: (text: string) => void };
	const number =
		(most: number, set: (n: number) => void) =>
		(text: string): void => {
			const n = parseFloat(text.replace(',', '.'));
			if (Number.isFinite(n)) set(limit(n, most));
		};
	const one = (key: 'r' | 'g' | 'b') =>
		number(255, (n) => choose(toHsv({ ...rgb, [key]: Math.round(n) }, hsv)));
	const fields = $derived.by((): Field[] => {
		if (way === 'RGB')
			return [
				{ label: 'Red', value: num(rgb.r), take: one('r') },
				{ label: 'Green', value: num(rgb.g), take: one('g') },
				{ label: 'Blue', value: num(rgb.b), take: one('b') }
			];
		if (way === 'HSV')
			return [
				{ label: 'Hue', value: num(hsv.h), unit: '°', take: number(360, (h) => choose({ h })) },
				{
					label: 'Saturation',
					value: num(hsv.s * 100),
					unit: '%',
					take: number(100, (n) => choose({ s: n / 100 }))
				},
				{
					label: 'Value',
					value: num(hsv.v * 100),
					unit: '%',
					take: number(100, (n) => choose({ v: n / 100 }))
				}
			];
		return [
			{
				label: 'Hex',
				value: solid,
				take(text) {
					const c = parse(text);
					if (c) choose(toHsv({ ...c, a: c.a < 1 ? c.a : hsv.a }, hsv));
				}
			}
		];
	});
	const opacity = $derived<Field>({
		label: 'Opacity',
		value: num(hsv.a * 100),
		unit: '%',
		take: number(100, (n) => choose({ a: n / 100 }))
	});
	/** The one that is written in keeps what was typed. */
	let typed = $state<{ label: string; text: string } | null>(null);

	// ---- the area ----

	function point(e: PointerEvent & { currentTarget: HTMLElement }) {
		const box = e.currentTarget.getBoundingClientRect();
		choose({
			s: limit((e.clientX - box.left) / box.width, 1),
			v: 1 - limit((e.clientY - box.top) / box.height, 1)
		});
	}
	function step(e: KeyboardEvent) {
		const by = e.shiftKey ? 0.1 : 0.01;
		const { s, v } = hsv;
		if (e.key === 'ArrowLeft') choose({ s: limit(s - by, 1) });
		else if (e.key === 'ArrowRight') choose({ s: limit(s + by, 1) });
		else if (e.key === 'ArrowUp') choose({ v: limit(v + by, 1) });
		else if (e.key === 'ArrowDown') choose({ v: limit(v - by, 1) });
		else return;
		e.preventDefault();
	}
</script>

{#snippet entry({ label, value, unit, take }: Field)}
	<label class="flex min-w-0 flex-1 flex-col gap-1">
		<span
			class="flex h-8 items-center rounded-lg border border-line2 px-2 text-muted-foreground focus-within:border-foreground"
		>
			<input
				class="w-full min-w-0 flex-1 bg-transparent text-foreground tabular-nums outline-none"
				aria-label={label}
				value={typed?.label === label ? typed.text : value}
				spellcheck="false"
				onfocus={(e) => e.currentTarget.select()}
				oninput={(e) => {
					typed = { label, text: e.currentTarget.value };
					take(e.currentTarget.value);
				}}
				onblur={() => (typed = null)}
				onkeydown={(e) => {
					if (e.key === 'Enter') close();
				}}
			/>{unit}
		</span>
		<small class="text-center text-[11.5px] text-muted-foreground" aria-hidden="true">
			{label}
		</small>
	</label>
{/snippet}

<Popover.Root bind:open={() => true, (on) => !on && close()}>
	<Popover.Content
		customAnchor={anchor}
		align="start"
		sideOffset={6}
		collisionPadding={8}
		class="w-76 gap-3 rounded-[14px] p-3.5 text-[13px]"
		role="dialog"
		aria-label="Colour"
		onCloseAutoFocus={(e) => {
			e.preventDefault();
			ws.view?.focus();
		}}
	>
		<div
			role="slider"
			tabindex="0"
			aria-label="Saturation and value"
			aria-valuenow={Math.round(hsv.s * 100)}
			aria-valuetext="Saturation {num(hsv.s * 100)} %, value {num(hsv.v * 100)} %"
			class="area"
			style:background-color="hsl({hsv.h} 100% 50%)"
			onpointerdown={(e) => {
				e.currentTarget.setPointerCapture(e.pointerId);
				point(e);
			}}
			onpointermove={(e) => {
				if (e.currentTarget.hasPointerCapture(e.pointerId)) point(e);
			}}
			onkeydown={step}
		>
			<i style:left="{hsv.s * 100}%" style:top="{(1 - hsv.v) * 100}%" style:background={solid}></i>
		</div>
		<div class="flex items-center gap-3.5">
			<div class="flex min-w-0 flex-1 flex-col gap-3">
				<input
					type="range"
					class="track hue"
					aria-label="Hue"
					min="0"
					max="360"
					step="any"
					style:--c="hsl({hsv.h} 100% 50%)"
					value={hsv.h}
					oninput={(e) => choose({ h: +e.currentTarget.value })}
				/>
				<input
					type="range"
					class="track opacity"
					aria-label="Opacity"
					min="0"
					max="100"
					step="any"
					style:--c={solid}
					value={hsv.a * 100}
					oninput={(e) => choose({ a: +e.currentTarget.value / 100 })}
				/>
			</div>
			<button
				class="flex h-9 w-13 overflow-hidden rounded-[9px] ring-1 ring-line2 outline-none ring-inset focus-visible:ring-2 focus-visible:ring-ring"
				aria-label="Back to the colour it was"
				title="Back to the colour it was"
				onclick={back}
			>
				<span class="h-full flex-1" style:background={first.hex}></span>
				<span class="h-full flex-1" style:background={now}></span>
			</button>
		</div>
		<div class="flex gap-0.5 rounded-[9px] bg-muted p-0.75" role="radiogroup" aria-label="As">
			{#each WAYS as w (w)}
				<button
					role="radio"
					aria-checked={way === w}
					class={[
						'h-6.5 flex-1 rounded-[7px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring',
						way === w ? 'bg-background shadow-xs' : 'text-muted-foreground'
					]}
					onclick={() => (way = w)}
				>
					{w}
				</button>
			{/each}
		</div>
		<div class="flex gap-2">
			{#each fields as f (f.label)}{@render entry(f)}{/each}
			{@render entry(opacity)}
		</div>
		<div class="border-t pt-2.75">
			<h4 class="mb-2 text-xs font-medium text-muted-foreground">Typst’s colours</h4>
			<div class="grid grid-cols-9 gap-1.5">
				{#each Object.entries(NAMES) as [n, colour] (n)}
					<button
						class="h-6.25 rounded-md inset-ring inset-ring-foreground/18 outline-offset-2 outline-ring focus-visible:outline-2"
						style:background={colour}
						aria-label={n}
						title={n}
						onclick={() => name(colour)}
					></button>
				{/each}
			</div>
		</div>
	</Popover.Content>
</Popover.Root>

<style>
	.area {
		position: relative;
		height: 176px;
		border-radius: 9px;
		background-image:
			linear-gradient(0deg, #000, transparent), linear-gradient(90deg, #fff, transparent);
		cursor: crosshair;
		touch-action: none;
		outline-offset: 2px;
	}
	.area:focus-visible {
		outline: 2px solid var(--ring);
	}
	.area i {
		position: absolute;
		width: 18px;
		height: 18px;
		border: 3px solid #fff;
		border-radius: 50%;
		box-shadow:
			0 0 0 1px rgb(0 0 0 / 0.35),
			0 1px 4px rgb(0 0 0 / 0.3);
		transform: translate(-50%, -50%);
	}
	.track {
		appearance: none;
		width: 100%;
		height: 12px;
		border-radius: 6px;
		cursor: pointer;
		outline-offset: 3px;
	}
	.track:focus-visible {
		outline: 2px solid var(--ring);
	}
	.hue {
		background: linear-gradient(90deg, red, #ff0 17%, lime 33%, cyan 50%, blue 67%, #f0f 83%, red);
	}
	.opacity {
		background:
			linear-gradient(90deg, transparent, var(--c)),
			repeating-conic-gradient(#bbb 0 25%, #fff 0 50%) 0 0/8px 8px;
	}
	.track::-webkit-slider-thumb {
		appearance: none;
		width: 18px;
		height: 18px;
		border: 3px solid #fff;
		border-radius: 50%;
		background: var(--c);
		box-shadow:
			0 0 0 1px rgb(0 0 0 / 0.35),
			0 1px 4px rgb(0 0 0 / 0.3);
	}
	.track::-moz-range-thumb {
		box-sizing: border-box;
		width: 18px;
		height: 18px;
		border: 3px solid #fff;
		border-radius: 50%;
		background: var(--c);
		box-shadow:
			0 0 0 1px rgb(0 0 0 / 0.35),
			0 1px 4px rgb(0 0 0 / 0.3);
	}
</style>
