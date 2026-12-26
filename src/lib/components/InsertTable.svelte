<script lang="ts">
	// How large a new table should be. Then it opens in its window.
	import { untrack } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { count } from '#lib/count.ts';
	import { emptyTable } from '#lib/editor/convert.ts';
	import { placeOf } from '#lib/editor/spot.ts';
	import type { Workspace } from '#lib/workspace.svelte.ts';
	import * as Popover from './ui/popover/index.ts';

	let { ws, at }: { ws: Workspace; at: NonNullable<Workspace['inserting']> } = $props();

	const [COLUMNS, ROWS] = [8, 6];
	let size = $state({ x: 4, y: 3 });
	let header = $state(true);
	let done = false;
	const { x, y, spot } = untrack(() => at);
	const anchor = { getBoundingClientRect: () => new DOMRect(x, y, 0, 0) };
	const file = untrack(() => ws.file!);
	const close = () => (ws.inserting = null);

	async function insert() {
		if (done) return;
		done = true;
		const { compiler, view } = ws;
		const pos = () => placeOf(ws.sync.doc, spot).from;
		const mode = await compiler?.steady(() => compiler.mode('/' + file.path, pos()));
		close();
		if (!view || ws.file?.id !== file.id || ws.readOnly) return;
		if (mode !== 'markup' && mode !== 'code')
			return void toast('A table can’t go here', { id: 'table' });
		const from = pos();
		const line = view.state.doc.lineAt(from);
		const [before, after] = [
			line.text.slice(0, from - line.from),
			line.text.slice(from - line.from)
		];
		const indent = /^\s*/.exec(line.text)![0];
		const made = emptyTable(size.x, size.y, header).replaceAll('\n', `\n${indent}`);
		const markup = mode === 'markup';
		// on lines of its own
		const start = !markup ? '' : before.trim() ? `\n${indent}#` : '#';
		const end = markup && after.trim() ? `\n${indent}` : '';
		ws.change([{ from, to: from, insert: start + made + end }], 'table');
		await ws.editTable(from + start.length + made.indexOf('[') + 1);
	}
	function key(e: KeyboardEvent) {
		const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
			e.key
		];
		if (by)
			size = {
				x: Math.min(COLUMNS, Math.max(1, size.x + by[0])),
				y: Math.min(ROWS, Math.max(1, size.y + by[1]))
			};
		else if (e.key === 'Enter' || (e.key === ' ' && !(e.target instanceof HTMLInputElement)))
			void insert();
		else return;
		e.preventDefault();
	}
</script>

<Popover.Root bind:open={() => true, (on) => !on && close()}>
	<Popover.Content
		customAnchor={anchor}
		align="start"
		sideOffset={6}
		collisionPadding={8}
		class="w-58 gap-0 rounded-[9px] p-3 text-[13px]"
		role="dialog"
		aria-label="Insert a table"
		onkeydown={key}
		onCloseAutoFocus={(e) => {
			e.preventDefault();
			if (!done) ws.view?.focus();
		}}
	>
		<button
			class="grid grid-cols-8 gap-0.75 rounded outline-offset-3 outline-ring focus-visible:outline-2"
			aria-label="Insert a table with {count(size.x, 'column')} and {count(size.y, 'row')}"
			onclick={insert}
		>
			{#each { length: COLUMNS * ROWS } as _, i (i)}
				{const [cx, cy] = $derived([(i % COLUMNS) + 1, Math.floor(i / COLUMNS) + 1])}
				<span
					role="presentation"
					data-size="{cx}x{cy}"
					class={[
						'h-5 rounded inset-ring',
						cx <= size.x && cy <= size.y
							? 'bg-foreground/20 inset-ring-muted-foreground'
							: 'inset-ring-line2'
					]}
					onpointerenter={() => (size = { x: cx, y: cy })}
				></span>
			{/each}
		</button>
		<p class="mt-2.25 font-medium" role="status">
			{count(size.x, 'column')}, {count(size.y, 'row')}
		</p>
		<label class="mt-2.25 flex items-center gap-2">
			<input type="checkbox" class="size-4 accent-foreground" bind:checked={header} />
			First row is the header
		</label>
	</Popover.Content>
</Popover.Root>
