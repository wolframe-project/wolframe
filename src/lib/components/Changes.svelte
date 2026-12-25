<script lang="ts">
	// One file of an earlier version, next to what it was in the version before.
	import { EditorView } from '@codemirror/view';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronUp from '@lucide/svelte/icons/chevron-up';
	import Undo2 from '@lucide/svelte/icons/undo-2';
	import { untrack } from 'svelte';
	import { count } from '#lib/api.ts';
	import { changesState } from '#lib/editor/changes.ts';
	import { changesIn, type TextChange } from '#lib/editor/diff.ts';
	import { typst } from '#lib/editor/typst.ts';
	import type { Past, Shown } from '#lib/past.svelte.ts';
	import { firstName, names } from '#lib/people.ts';
	import Bytes from './app/Bytes.svelte';
	import { Button } from './ui/button/index.ts';

	let {
		past,
		narrow,
		bringBack
	}: { past: Past; narrow: boolean; bringBack: (file: Shown) => void } = $props();

	const file = $derived(past.file);
	const text = $derived(!!(file?.now ?? file?.before)?.text);
	let box = $state<HTMLElement>();
	let view: EditorView | undefined;
	let changes = $state.raw<TextChange[]>([]);

	$effect(() => {
		if (!box) return;
		const v = (view = new EditorView({ parent: box }));
		return () => {
			v.destroy();
			view = undefined;
		};
	});
	$effect(() => {
		const f = file;
		if (!box || !f || !text) return;
		const { compiler } = past;
		untrack(() => {
			const v = view!;
			const path = f.now && '/' + f.now.path;
			const now = f.now?.text?.toString() ?? '';
			// (all of a new file is new)
			const all = f.before?.text ? changesIn(f.before.text.toString(), now) : [];
			changes = all;
			v.setState(
				changesState({
					text: now,
					changes: all,
					gone: !f.now,
					reveal: (pos) => void (f.now && past.reveal(f.now.path, pos)),
					extra: compiler && path?.endsWith('.typ') ? typst(compiler, path, past.goto) : []
				})
			);
			show(all[0]?.from ?? 0);
			if (f.now && f.kind !== 'same') void past.reveal(f.now.path, all[0]?.to ?? 0);
		});
	});
	// runs after the file has been opened
	$effect(() => {
		const spot = past.spot;
		if (!spot || !view) return;
		const at = Math.min(spot.at, view.state.doc.length);
		view.dispatch({
			selection: { anchor: at },
			effects: EditorView.scrollIntoView(at, { y: 'center' })
		});
	});
	function show(at: number) {
		view!.dispatch({
			selection: { anchor: at },
			effects: EditorView.scrollIntoView(at, { yMargin: 80 })
		});
	}
	function step(by: 1 | -1) {
		if (!view || !changes.length) return;
		const { head } = view.state.selection.main;
		const next =
			by > 0
				? (changes.find((c) => c.from > head) ?? changes[0])
				: (changes.findLast((c) => c.from < head) ?? changes.at(-1)!);
		show(next.from);
		view.focus();
	}

	const people = $derived(past.version?.people.map((p) => firstName(p.display)) ?? []);
	/** Who did it, where that is certain. */
	const by = $derived(people.length === 1 ? ` by ${people[0]}` : '');
	const says = $derived.by(() => {
		if (!file) return '';
		const many = `${count(changes.length, 'change')}${narrow ? '' : ` by ${names(people)}`}`;
		switch (file.kind) {
			case 'new':
				return `new${by && `,${by}`}`;
			case 'deleted':
				return `deleted${by}`;
			case 'replaced':
				return `replaced${by}`;
			case 'renamed':
				return `was ${file.was}${changes.length ? `, ${many}` : ''}`;
			case 'same':
				return 'unchanged in this version';
			default:
				return many;
		}
	});
</script>

{#snippet picture(label: string, path: string, hash: string)}
	<figure class="flex min-w-0 flex-1 flex-col">
		<div class="min-h-0 flex-1"><Bytes {path} {hash} load={past.blob} /></div>
		<figcaption class="mt-2 text-center text-muted-foreground">{label}</figcaption>
	</figure>
{/snippet}

<main class="flex h-full min-w-0 flex-col text-[13px]">
	{#if file}
		<div class="flex h-11 shrink-0 items-center gap-2 border-b pr-2.5 pl-4.5">
			<b class="truncate font-semibold">{(file.now ?? file.before)?.path}</b>
			<span class="min-w-0 flex-1 truncate text-muted-foreground" role="status">{says}</span>
			{#if text && file.now && changes.length}
				<Button
					variant="ghost"
					size="icon-sm"
					title="Change before"
					aria-label="Change before"
					onclick={() => step(-1)}
				>
					<ChevronUp />
				</Button>
				<Button
					variant="ghost"
					size="icon-sm"
					title="Next change"
					aria-label="Next change"
					onclick={() => step(1)}
				>
					<ChevronDown />
				</Button>
			{/if}
			<Button
				variant="outline"
				size="sm"
				class="gap-1.5 text-[13px]"
				onclick={() => bringBack(file)}
			>
				<Undo2 />Bring this file back
			</Button>
		</div>
	{/if}
	<div class="relative min-h-0 flex-1">
		<div bind:this={box} class={['h-full min-h-0', !text && 'invisible']}></div>
		{#if file && !text}
			<div class="absolute inset-0 flex gap-5 bg-background p-6">
				{#if file.before?.blob && file.kind !== 'same'}
					{@render picture(file.now ? 'Before' : 'Until then', file.before.path, file.before.blob)}
				{/if}
				{#if file.now?.blob}
					{@render picture('In this version', file.now.path, file.now.blob)}
				{/if}
			</div>
		{/if}
	</div>
</main>
