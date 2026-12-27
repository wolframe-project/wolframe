<script lang="ts" module>
	import type { Component } from 'svelte';
	export type Command = { label: string; Icon: Component; run: () => void };
</script>

<script lang="ts">
	// One field for files, headings and commands.
	import Hash from '@lucide/svelte/icons/hash';
	import { tick } from 'svelte';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import type { HeadingAt } from '#lib/core/types.ts';
	import { find, type Found } from '#lib/find.ts';
	import { fileIcon } from '#lib/icons.ts';
	import { withMod } from '#lib/keys.ts';
	import type { FileEntry } from '#lib/project.ts';
	import { nameOf, parentOf } from '#lib/tree.ts';
	import type { Workspace } from '#lib/workspace.svelte.ts';

	let { ws, commands }: { ws: Workspace; commands: Command[] } = $props();

	type Entry = {
		text: string;
		marks: Found<unknown>['marks'];
		detail: string;
		Icon: Component;
		run: () => void;
	};

	let open = $state(false);
	let query = $state('');
	let at = $state(0);
	let headings = $state.raw<HeadingAt[]>([]);
	let list = $state<HTMLElement>();
	/** What was chosen; done when the dialog is gone, as it may open another one. */
	let chosen: (() => void) | null = null;

	const file = ({ item: f, marks }: Found<FileEntry>): Entry => ({
		text: nameOf(f.path),
		marks,
		detail: parentOf(f.path),
		Icon: fileIcon(f) as Component,
		run: () => {
			ws.open = f.id;
			void tick().then(() => ws.view?.focus());
		}
	});
	const command = ({ item, marks }: Found<Command>): Entry => ({
		text: item.label,
		marks,
		detail: '',
		Icon: item.Icon,
		run: item.run
	});
	const plain = <T,>(item: T): Found<T> => ({ item, marks: [] });

	const groups = $derived.by(() => {
		if (!open) return [];
		if (!query.trim()) {
			const used = ws.tabs.used.toReversed();
			const rank = (f: FileEntry) => (used.includes(f.id) ? used.indexOf(f.id) : used.length);
			const files = ws.files.filter((f) => f.id !== ws.open).sort((a, b) => rank(a) - rank(b));
			return [
				{ title: 'Files, used last', all: files.slice(0, 6).map(plain).map(file) },
				{ title: 'Commands', all: commands.slice(0, 5).map(plain).map(command) }
			].filter((g) => g.all.length);
		}
		return [
			{
				title: 'Headings',
				all: find(headings, (h) => [h.text], query)
					.slice(0, 8)
					.map(({ item: h, marks }): Entry => ({
						text: h.text,
						marks,
						detail: h.path.slice(1),
						Icon: Hash as Component,
						run: () => void jump(h)
					}))
			},
			{
				title: 'Files',
				all: find(ws.files, (f) => [nameOf(f.path), parentOf(f.path)], query)
					.slice(0, 8)
					.map(file)
			},
			{ title: 'Commands', all: find(commands, (c) => [c.label], query).map(command) }
		].filter((g) => g.all.length);
	});
	const entries = $derived(groups.flatMap((g) => g.all));

	const outline = async () =>
		(await ws.compiler?.steady(() => ws.compiler!.outline()))?.headings ?? [];
	/** Somebody may have written above it since. */
	async function jump(h: HeadingAt) {
		const same = (await outline()).filter((o) => o.path === h.path && o.text === h.text);
		const far = (o: HeadingAt) => Math.abs(o.pos - h.pos);
		const now = same.sort((a, b) => far(a) - far(b))[0] ?? h;
		ws.goto(now.path, now.pos);
	}
	async function show() {
		query = '';
		at = 0;
		open = true;
		headings = await outline();
	}
	function take(e: Entry | undefined) {
		if (!e) return;
		chosen = e.run;
		open = false;
	}
	function key(e: KeyboardEvent) {
		if (e.isComposing) return;
		const n = entries.length;
		if (e.key === 'ArrowDown' && n) at = (at + 1) % n;
		else if (e.key === 'ArrowUp' && n) at = (at + n - 1) % n;
		else if (e.key === 'Enter') take(entries[at]);
		else return;
		e.preventDefault();
		void tick().then(() =>
			list?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
		);
	}
	function parts({ text, marks }: Entry) {
		const out: { text: string; on: boolean }[] = [];
		let from = 0;
		for (const [a, b] of marks) {
			if (a > from) out.push({ text: text.slice(from, a), on: false });
			if (b > Math.max(a, from)) out.push({ text: text.slice(Math.max(a, from), b), on: true });
			from = Math.max(from, b);
		}
		return [...out, { text: text.slice(from), on: false }];
	}
</script>

<svelte:window
	onkeydowncapture={(e) => {
		if (!withMod(e) || e.key.toLowerCase() !== 'p') return;
		e.preventDefault(); // the browser would print the page
		e.stopPropagation();
		if (open) open = false;
		// (one that is just fading out is no longer in the way)
		else if (
			!document.querySelector(':is([role=dialog], [role=alertdialog]):not([data-state=closed])')
		)
			void show();
	}}
/>

<Dialog.Root bind:open>
	<Dialog.Content
		showCloseButton={false}
		aria-describedby={undefined}
		class="top-23 block translate-y-0 gap-0 overflow-hidden rounded-[14px] p-0 text-[13px] sm:max-w-[600px]"
		onCloseAutoFocus={(e) => {
			e.preventDefault();
			const run = chosen;
			chosen = null;
			if (run) run();
			else ws.view?.focus();
		}}
	>
		<Dialog.Title class="sr-only">Quick open</Dialog.Title>
		<!-- (at once: the dialog itself does it a moment later, and what is typed until then would go
		     into the document) -->
		<input
			{@attach (el) => el.focus()}
			class="h-12.5 w-full border-b bg-transparent px-4.5 text-[15px] outline-none placeholder:text-muted-foreground"
			placeholder="File, heading or command"
			aria-label="File, heading or command"
			role="combobox"
			aria-expanded="true"
			aria-controls="quick-list"
			aria-activedescendant={entries.length ? `quick-${at}` : undefined}
			autocomplete="off"
			spellcheck="false"
			bind:value={query}
			oninput={() => (at = 0)}
			onkeydown={key}
		/>
		<div
			bind:this={list}
			id="quick-list"
			role="listbox"
			aria-label="Found"
			class="max-h-[min(480px,60vh)] overflow-auto p-1.5"
		>
			{#each groups as g, n (g.title)}
				{const before = $derived(groups.slice(0, n).reduce((sum, o) => sum + o.all.length, 0))}
				<div role="group" aria-label={g.title}>
					<div class="mx-2.5 mt-2 mb-1 text-xs font-semibold text-muted-foreground">{g.title}</div>
					{#each g.all as e, i (i)}
						{const { Icon } = $derived(e)}
						<!-- svelte-ignore a11y_click_events_have_key_events (the field has the keys) -->
						<div
							id="quick-{before + i}"
							role="option"
							tabindex="-1"
							aria-selected={before + i === at}
							class="flex h-8.5 cursor-default items-center gap-2.5 rounded-[7px] px-2.5 aria-selected:bg-muted"
							onmousemove={() => (at = before + i)}
							onclick={() => take(e)}
						>
							<Icon class="size-3.75 shrink-0 text-muted-foreground" />
							<span class="min-w-0 truncate">
								{#each parts(e) as p, k (k)}{#if p.on}<b class="font-bold">
											{p.text}
										</b>{:else}{p.text}{/if}{/each}
							</span>
							<span class="ml-auto truncate pl-3 text-xs text-muted-foreground">{e.detail}</span>
						</div>
					{/each}
				</div>
			{:else}
				<p class="px-2.5 py-2 text-muted-foreground">Nothing with that name in this document</p>
			{/each}
		</div>
	</Dialog.Content>
</Dialog.Root>
