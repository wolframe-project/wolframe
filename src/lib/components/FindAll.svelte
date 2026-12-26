<script lang="ts">
	// Finding and replacing in all files, in the place of the file list.
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import X from '@lucide/svelte/icons/x';
	import { onDestroy, tick, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { MOST, placesIn, replacement, replacing, search, write, type Hit } from '#lib/across.ts';
	import { count } from '#lib/api.ts';
	import { fileIcon } from '#lib/icons.ts';
	import type { Workspace } from '#lib/workspace.svelte.ts';
	import { Button } from './ui/button/index.ts';

	let { ws, close }: { ws: Workspace; close: () => void } = $props();

	/** So many lines are shown: more would only be slow. */
	const LINES = 500;

	const query = $derived(ws.query);
	const closed = new SvelteSet<string>();
	let wrong = $state(false);
	/** The one that was gone to last. */
	let at = $state(-1);
	let first = $state<HTMLInputElement>();
	let list = $state<HTMLElement>();

	const hits = $derived(ws.found.flatMap((f) => f.hits));
	/** With where each file begins among all of them. */
	const groups = $derived.by(() => {
		let from = 0;
		return ws.found.map((f) => ({ ...f, from: (from += f.hits.length) - f.hits.length }));
	});
	const many = $derived(hits.length >= MOST);
	const says = $derived.by(() => {
		if (wrong) return 'Not a regular expression';
		if (!query.find) return '';
		if (!hits.length) return 'Not found';
		return `${many ? 'More than ' : ''}${hits.length.toLocaleString('en')} in ${count(ws.found.length, 'file')}`;
	});

	function look() {
		const found = search(ws.files, query);
		wrong = !found;
		ws.found = found ?? [];
	}
	// at once for another question, after a pause when the text changes
	$effect(() => {
		void [query.find, query.exact, query.regexp];
		untrack(() => {
			at = -1;
			look();
		});
	});
	$effect(() => {
		const map = ws.sync.doc.getMap('files');
		let t: ReturnType<typeof setTimeout> | undefined;
		const later = () => {
			clearTimeout(t);
			t = setTimeout(look, 200);
		};
		map.observeDeep(later);
		return () => {
			clearTimeout(t);
			map.unobserveDeep(later);
		};
	});
	onDestroy(() => (ws.found = []));
	// (also when it is called up again)
	$effect(() => {
		void ws.called;
		untrack(() => first?.select());
	});

	async function go(i: number, stay = false) {
		const h = hits[i];
		const file = ws.files.find((f) => f.id === h?.id);
		if (!file) return;
		at = i;
		ws.goto('/' + file.path, h.from, '', h.to);
		if (!stay) return;
		// the text takes the focus when it goes there
		await tick();
		first?.focus();
		list?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
	}
	function put(hits: Hit[], say: boolean) {
		const { doc } = ws.sync;
		const changes = replacing(doc, hits, query.by, query);
		if (changes.length)
			ws.step(() => write(doc, changes), say ? `${placesIn(changes)} replaced` : '');
		look();
	}
	const all = () =>
		put(
			(search(ws.files, query, Infinity) ?? []).flatMap((f) => f.hits),
			true
		);

	/** The line around it, short enough that what was found can be seen. */
	const before = (h: Hit) =>
		h.before.length > 20 ? '…' + h.before.slice(-19).replace(/^\S*\s+(?=\S)/, '') : h.before;
	const short = (s: string) => (s.length > 100 ? s.slice(0, 100) + '…' : s);

	const FIELD =
		'h-7.5 min-w-0 flex-1 rounded-[7px] bg-muted px-2.5 outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring';
	const TOGGLE =
		'h-6.5 min-w-7 rounded-md px-1.5 font-mono text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-muted aria-pressed:text-foreground';
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape from any of its fields) -->
<nav
	aria-label="Find in all files"
	class="flex h-full flex-col bg-panel text-[13px]"
	onkeydown={(e) => {
		if (e.key !== 'Escape' || e.isComposing) return;
		e.preventDefault();
		close();
	}}
>
	<div class="flex h-9 shrink-0 items-center border-b pr-1.5 pl-3 text-xs font-semibold">
		<span class="flex-1">Find in all files</span>
		<button
			title="Close"
			aria-label="Close"
			class="grid size-6.5 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
			onclick={close}
		>
			<X class="size-4" />
		</button>
	</div>
	<div class="flex shrink-0 flex-col gap-1.5 border-b p-2.5">
		<div class="flex items-center gap-1">
			<input
				bind:this={first}
				bind:value={query.find}
				class={FIELD}
				aria-label="Find"
				placeholder="Find"
				autocomplete="off"
				spellcheck="false"
				onkeydown={(e) => {
					if (e.key !== 'Enter' || e.isComposing || !hits.length) return;
					e.preventDefault();
					const next = at + (e.shiftKey ? -1 : 1);
					void go((next + hits.length) % hits.length, true);
				}}
			/>
			<button
				class={TOGGLE}
				title="Match case"
				aria-label="Match case"
				aria-pressed={query.exact}
				onclick={() => (query.exact = !query.exact)}
			>
				Aa
			</button>
			<button
				class={TOGGLE}
				title="Regular expression"
				aria-label="Regular expression"
				aria-pressed={query.regexp}
				onclick={() => (query.regexp = !query.regexp)}
			>
				.*
			</button>
		</div>
		{#if !ws.readOnly}
			<input
				bind:value={query.by}
				class={[FIELD, 'flex-none']}
				aria-label="Replace with"
				placeholder="Replace with"
				autocomplete="off"
				spellcheck="false"
			/>
		{/if}
		{#if says}
			<div class="flex min-h-7 items-center gap-1">
				<span role="status" class="flex-1 text-[12.5px] text-muted-foreground">{says}</span>
				{#if hits.length && !ws.readOnly}
					<Button variant="outline" class="h-7 px-2.5 text-[13px]" onclick={all}>
						Replace all
					</Button>
				{/if}
			</div>
		{/if}
	</div>
	<div bind:this={list} class="min-h-0 flex-1 overflow-auto py-1">
		{#each groups as g (g.file.id)}
			{const Icon = $derived(fileIcon(g.file))}
			{const Fold = $derived(closed.has(g.file.id) ? ChevronRight : ChevronDown)}
			<button
				class="flex h-7 w-full items-center gap-1.75 px-2.5 text-left font-medium outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
				aria-expanded={!closed.has(g.file.id)}
				onclick={() => closed.delete(g.file.id) || closed.add(g.file.id)}
			>
				<Fold class="size-3.5 shrink-0 text-muted-foreground" />
				<Icon class="size-3.5 shrink-0 text-muted-foreground" />
				<span class="min-w-0 truncate">{g.file.path}</span>
				<small class="ml-auto pl-2 text-[11.5px] font-normal text-muted-foreground">
					{g.hits.length}
				</small>
			</button>
			{#if !closed.has(g.file.id)}
				{#each g.hits.slice(0, Math.max(0, LINES - g.from)) as h, i (i)}
					<div class="group relative">
						<button
							data-hit
							aria-current={g.from + i === at}
							title="Line {h.line}"
							class="block w-full truncate py-0.75 pr-2.5 pl-7.75 text-left font-mono text-xs leading-[1.55] text-muted-foreground outline-none group-hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current=true]:bg-muted"
							onclick={() => go(g.from + i)}
						>
							{before(h)}{#if query.by && !ws.readOnly}<del>{short(h.text)}</del>
								<ins>{short(replacement(h, query.by, query))}</ins>{:else}<mark>
									{short(h.text)}
								</mark>{/if}{short(h.after)}
						</button>
						{#if query.by && !ws.readOnly}
							<Button
								variant="outline"
								class="absolute top-px right-2 h-6 bg-background px-2 text-xs opacity-0 group-hover:opacity-100 focus-visible:opacity-100 dark:bg-background"
								onclick={() => put([h], false)}
							>
								Replace
							</Button>
						{/if}
					</div>
				{/each}
			{/if}
		{/each}
		{#if hits.length > LINES}
			<p class="px-2.5 py-2 text-[12.5px] text-muted-foreground">
				Only the first {LINES} are listed
			</p>
		{/if}
	</div>
</nav>

<style>
	mark {
		border-radius: 2px;
		background: color-mix(in srgb, oklch(0.8 0.15 85) 45%, transparent);
		color: var(--foreground);
	}
	del {
		background: color-mix(in srgb, var(--del) 12%, transparent);
		color: var(--del);
	}
	ins {
		background: color-mix(in srgb, var(--add) 15%, transparent);
		color: var(--add);
		text-decoration: none;
	}
</style>
