<script lang="ts">
	// The window for the projector. It shows what the presenter's window sends, sends back keys and
	// mouse, and knows nothing else: no notes, no times, no messages.
	import { untrack } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import Projected from '#lib/components/talk/Projected.svelte';
	import { Images, type Sheet } from '#lib/drawn.ts';
	import { FILL, stayAwake } from '#lib/screens.ts';
	import * as stage from '#lib/stage.ts';
	import { actionOf } from '#lib/talk.ts';
	import { forgetTalks } from '#lib/unsent.ts';

	type Deck = { images: Images; pages: SvelteMap<number, Sheet> };

	/** Of the slides that are shown, and of newer ones that are just coming in. */
	const decks = new SvelteMap<number, Deck>();
	const deckOf = (id: number) => {
		if (!decks.has(id)) decks.set(id, { images: new Images(), pages: new SvelteMap() });
		return decks.get(id)!;
	};
	let show = $state.raw<stage.Show | null>(null);
	/** The last one that could be shown: it stays until the next one is here. */
	let shown = $state.raw<{ page: Sheet; images: Images } | null>(null);
	const nothing = new Images();
	let strokes = $state.raw<stage.Stroke[]>([]);
	let ended = $state(false);
	let full = $state(!!document.fullscreenElement);

	const wanted = $derived.by(() => {
		const deck = show ? decks.get(show.deck) : undefined;
		const page = deck?.pages.get(show!.page ?? -1);
		return page && { page, images: deck!.images };
	});
	$effect(() => {
		if (wanted) shown = wanted;
	});

	let say: (m: stage.FromStage) => void = () => {};
	const here = () => say({ is: 'here', deck: decks.size ? (show?.deck ?? null) : null, full });
	$effect(() => {
		// (a window gets a copy of what the one that opened it remembers)
		forgetTalks();
		const name = location.hash.slice(1);
		if (!stage.isName(name)) return void (ended = true);
		const channel = stage.channel(name);
		say = (m) => channel.postMessage(m);
		channel.addEventListener('message', ({ data }) => {
			const m = stage.fromPresenter(data);
			if (m) hear(m);
		});
		const leave = () => say({ is: 'closed' });
		window.addEventListener('pagehide', leave);
		// (not again whenever it fills the screen or stops to)
		say({ is: 'here', deck: null, full: untrack(() => full) });
		const awake = stayAwake();
		return () => {
			leave();
			window.removeEventListener('pagehide', leave);
			channel.close();
			awake();
			for (const { images } of decks.values()) images.close();
		};
	});
	function hear(m: stage.FromPresenter) {
		switch (m.is) {
			case 'there':
				return here();
			case 'image':
				return deckOf(m.deck).images.add(m.image, m.blob);
			case 'page': {
				const { svg, width, height } = m;
				const { pages } = deckOf(m.deck);
				if (!pages.has(m.page)) pages.set(m.page, { svg, width, height });
				return;
			}
			case 'show': {
				ended = false;
				const before = show?.deck;
				show = m;
				if (before !== m.deck) {
					for (const id of [...decks.keys()].filter((id) => id < m.deck)) {
						const { images } = decks.get(id)!;
						decks.delete(id);
						setTimeout(() => images.close(), 10_000);
					}
					here();
				}
				return;
			}
			case 'strokes':
				return void (strokes = m.strokes);
			case 'end':
				window.close();
				ended = true;
		}
	}

	async function fill(on = !document.fullscreenElement) {
		await (on ? document.documentElement.requestFullscreen() : document.exitFullscreen()).catch(
			() => {}
		);
	}
	function key(e: KeyboardEvent) {
		const action = actionOf(e);
		if (!action) return;
		e.preventDefault();
		if (action === 'full') void fill();
		else if (action !== 'nothing') say({ is: 'action', action });
	}
	function mouse(what: stage.Mouse, at: stage.Point) {
		// (a click goes on, but not while the window is still being put in its place)
		if (what === 'down' && !show?.mouse && !full) return;
		say({ is: 'mouse', what, at });
	}
</script>

<svelte:head><title>Slides</title></svelte:head>
<svelte:window
	onkeydown={key}
	onmessage={(e) => e.origin === location.origin && e.data === FILL && fill(true)}
/>
<svelte:document
	onfullscreenchange={() => {
		full = !!document.fullscreenElement;
		here();
	}}
/>

<div role="presentation" class="fixed inset-0 bg-black" ondblclick={() => !full && fill()}>
	{#if ended || !show}
		<div class="grid size-full place-items-center text-center text-[15px]/6 text-[#ddd]">
			{#if ended}
				<p>
					<b class="font-semibold text-white">No talk is going on</b><br />
					Start it with “Present” in the document.
				</p>
			{/if}
		</div>
	{:else}
		<Projected
			page={shown?.page ?? null}
			images={shown?.images ?? nothing}
			strokes={wanted ? strokes : []}
			pointer={show.pointer}
			part={show.frame}
			black={show.black || show.page === null}
			tool={show.mouse}
			quiet={full}
			{mouse}
		/>
		{#if !full}
			<p
				class="absolute bottom-10 left-1/2 flex -translate-x-1/2 items-center gap-2.5 rounded-xl bg-[#171717] px-4 py-2.5 text-sm font-medium whitespace-nowrap text-white shadow-[0_0_0_1px_rgb(255_255_255/0.16),0_10px_30px_rgb(0_0_0/0.3)]"
			>
				Move this window to the projector, then double-click or press
				<kbd class="rounded-[5px] bg-white/18 px-1.75 font-sans text-xs/5 font-semibold">F</kbd>
			</p>
		{/if}
	{/if}
</div>
