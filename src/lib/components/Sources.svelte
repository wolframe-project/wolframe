<script lang="ts">
	// A source to cite: first those of the document, then what Crossref finds.
	import Book from '@lucide/svelte/icons/book';
	import Globe from '@lucide/svelte/icons/globe';
	import { tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { write } from '#lib/across.ts';
	import { api, Failed } from '#lib/api.ts';
	import { add, sources, type Entry, type Source } from '#lib/bib.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { placeOf } from '#lib/editor/spot.ts';
	import { find } from '#lib/find.ts';
	import { addText } from '#lib/project.ts';
	import type { Citing, Workspace } from '#lib/workspace.svelte.ts';

	let { ws }: { ws: Workspace } = $props();

	let query = $state('');
	let at = $state(0);
	let have = $state.raw<Entry[]>([]);
	/** What Crossref said to `asked`. */
	let found = $state.raw<Source[]>([]);
	let asked = $state('');
	let trouble = $state('');
	let list = $state<HTMLElement>();
	let chosen: { entry?: Entry; source?: Source } | null = null;
	/** Kept until the dialog is gone. */
	let citing: Citing | null = null;

	const open = $derived(!!ws.citing);
	const wanted = $derived(query.replace(/\s+/g, ' ').trim());
	/** Shorter ones would find anything. */
	const enough = $derived(wanted.length > 2);

	$effect(() => {
		if (!ws.citing) return;
		citing = ws.citing;
		query = citing.typed;
		have = sources(ws.files);
		[at, found, asked, trouble] = [0, [], '', ''];
	});
	$effect(() => {
		const q = wanted;
		if (!open || !enough || q === asked) return;
		let over = false;
		const t = setTimeout(async () => {
			let [now, why]: [Source[], string] = [[], ''];
			try {
				now = await api<Source[]>('GET', `/api/sources?q=${encodeURIComponent(q)}`);
			} catch (e) {
				const { status, message } = e as Failed;
				why = [401, 429].includes(status) ? message : 'Crossref can’t be reached right now';
			}
			if (over) return;
			[found, trouble, asked] = [now, why, q];
			at = Math.min(at, Math.max(0, entries.length - 1));
		}, 400);
		return () => {
			over = true;
			clearTimeout(t);
		};
	});

	const own = $derived(
		(wanted
			? find(have, (e) => [e.title, e.authors, e.key, e.year, e.within, e.doi], wanted)
			: have.map((item) => ({ item }))
		)
			.slice(0, 50)
			.map(({ item }) => item)
	);
	const others = $derived(
		wanted === asked && enough
			? found.filter((s) => !s.doi || !own.some((e) => e.doi === s.doi.toLowerCase()))
			: []
	);
	const entries = $derived([
		...own.map((entry) => ({ entry, source: undefined })),
		...others.map((source) => ({ entry: undefined, source }))
	]);
	const note = $derived.by(() => {
		if (!wanted) return have.length ? '' : 'Type an author, a title or a DOI';
		if (!enough) return '';
		if (wanted !== asked) return 'Looking at Crossref…';
		return trouble || (entries.length ? '' : 'Nothing found for that');
	});

	const about = (e: Entry) => [e.authors, e.year, e.within].filter(Boolean).join(' · ');
	const aboutSource = (s: Source) => {
		const names = s.authors.map((a) => a.family);
		const some = names.length > 4 ? [...names.slice(0, 3), 'and others'] : names;
		return [some.join(', '), s.year, s.within || s.publisher].filter(Boolean).join(' · ');
	};

	async function take({ entry, source }: { entry?: Entry; source?: Source }) {
		const { doc } = ws.sync;
		const { id, spot } = citing!;
		const file = () => ws.files.find((f) => f.id === id);
		const { compiler, view } = ws;
		const mode =
			spot && compiler
				? await compiler.steady(() =>
						compiler.mode('/' + (file()?.path ?? ''), placeOf(doc, spot).from)
					)
				: null;
		if (ws.readOnly) return;
		// from here on nothing can come in between
		const made = entry
			? { key: entry.key, make: null, changes: [], path: '' }
			: add(ws.files, ws.main, source!);
		if ('reason' in made) return void toast(made.reason);
		const { key, make, path } = made;
		const changes = [...made.changes];
		let end: number | null = null;
		const f = file();
		if (spot && f?.text) {
			const { from, to } = placeOf(doc, spot);
			const text = f.text.toString();
			let cite = { code: `cite(<${key}>)`, math: `#cite(<${key}>)` }[mode as string] ?? `@${key}`;
			// what comes next would belong to the key, or to the citation
			if (
				cite.startsWith('@') &&
				/^[\p{L}\p{N}_\-[]|^[:.][\p{L}\p{N}_]/u.test(text.slice(to, to + 3))
			)
				cite += ' ';
			changes.push({ path: '/' + f.path, from, to, text: cite });
			end = from + cite.length;
		}
		const shown = ws.open === id && !!view;
		if (make || made.changes.length)
			ws.step(() => {
				if (make) addText(doc, path, make);
				write(doc, changes);
			}, `“${source!.title}” is in ${path}`);
		else if (shown && end !== null) {
			const { from, to, text: insert } = changes[0];
			view.dispatch({ changes: { from, to, insert }, userEvent: 'input.cite' });
		}
		if (shown && end !== null) view.dispatch({ selection: { anchor: end } });
		view?.focus();
	}

	function key(e: KeyboardEvent) {
		if (e.isComposing) return;
		const n = entries.length;
		if (e.key === 'ArrowDown' && n) at = (at + 1) % n;
		else if (e.key === 'ArrowUp' && n) at = (at + n - 1) % n;
		else if (e.key === 'Enter') choose(at);
		else return;
		e.preventDefault();
		void tick().then(() =>
			list?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
		);
	}
	function choose(i: number) {
		if (!entries[i]) return;
		chosen = entries[i];
		ws.citing = null;
	}
</script>

{#snippet row(i: number, Icon: typeof Book, title: string, more: string, key: string)}
	<!-- svelte-ignore a11y_click_events_have_key_events (the field has the keys) -->
	<div
		id="source-{i}"
		role="option"
		tabindex="-1"
		aria-selected={i === at}
		class="flex cursor-default items-start gap-2.5 rounded-[7px] px-2.5 py-1.75 leading-[1.45] aria-selected:bg-muted"
		onmousemove={() => (at = i)}
		onclick={() => choose(i)}
	>
		<Icon class="mt-0.5 size-3.75 shrink-0 text-muted-foreground" />
		<div class="min-w-0 flex-1">
			<div class="line-clamp-3 font-medium break-words">{title}</div>
			<div class="line-clamp-2 text-[12.5px] break-words text-muted-foreground">{more}</div>
		</div>
		{#if key}<small class="shrink-0 pl-3.5 text-xs text-muted-foreground">{key}</small>{/if}
	</div>
{/snippet}

<Dialog.Root bind:open={() => open, (on) => on || (ws.citing = null)}>
	<Dialog.Content
		showCloseButton={false}
		aria-describedby={undefined}
		class="top-23 block translate-y-0 gap-0 overflow-hidden rounded-[14px] p-0 text-[13px] sm:max-w-[600px]"
		onCloseAutoFocus={(e) => {
			e.preventDefault();
			const what = chosen;
			chosen = null;
			if (what) void take(what);
			else ws.view?.focus();
		}}
	>
		<Dialog.Title class="sr-only">Find a source</Dialog.Title>
		<input
			class="h-12.5 w-full border-b bg-transparent px-4.5 text-[15px] outline-none placeholder:text-muted-foreground"
			placeholder="Author, title or DOI"
			aria-label="Author, title or DOI"
			role="combobox"
			aria-expanded="true"
			aria-controls="source-list"
			aria-activedescendant={entries.length ? `source-${at}` : undefined}
			autocomplete="off"
			spellcheck="false"
			bind:value={query}
			oninput={() => (at = 0)}
			onkeydown={key}
		/>
		<div class="max-h-[min(480px,60vh)] overflow-auto p-1.5">
			<div bind:this={list} id="source-list" role="listbox" aria-label="Sources">
				{#if own.length}
					<div role="group" aria-label="In this document">
						<div class="mx-2.5 mt-2 mb-1 text-xs font-semibold text-muted-foreground">
							In this document
						</div>
						{#each own as e, i (i)}
							{@render row(i, Book, e.title || e.key, about(e), e.key)}
						{/each}
					</div>
				{/if}
				{#if others.length}
					<div role="group" aria-label="Found at Crossref">
						<div class="mx-2.5 mt-2 mb-1 text-xs font-semibold text-muted-foreground">
							Found at Crossref
						</div>
						{#each others as s, i (i)}
							{@render row(own.length + i, Globe, s.title, aboutSource(s), '')}
						{/each}
					</div>
				{/if}
			</div>
			{#if note}<p role="status" class="px-2.5 py-2 text-muted-foreground">{note}</p>{/if}
		</div>
	</Dialog.Content>
</Dialog.Root>
