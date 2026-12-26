<script lang="ts">
	// A table as a table: every cell in its place, with its source in it. It lies over the source, and
	// everything is in the text at once.
	import GripVertical from '@lucide/svelte/icons/grip-vertical';
	import PanelTop from '@lucide/svelte/icons/panel-top';
	import Plus from '@lucide/svelte/icons/plus';
	import TableCellsMerge from '@lucide/svelte/icons/table-cells-merge';
	import TableCellsSplit from '@lucide/svelte/icons/table-cells-split';
	import TextAlignCenter from '@lucide/svelte/icons/text-align-center';
	import TextAlignEnd from '@lucide/svelte/icons/text-align-end';
	import TextAlignStart from '@lucide/svelte/icons/text-align-start';
	import Trash from '@lucide/svelte/icons/trash';
	import { untrack, type Component } from 'svelte';
	import type { Cell } from '#lib/core/types.ts';
	import { moved } from '#lib/edits.ts';
	import { copied } from '#lib/editor/convert.ts';
	import { mac } from '#lib/keys.ts';
	import { WHY, type Lane, type Point, type TableEditing } from '#lib/table.svelte.ts';
	import type { Workspace } from '#lib/workspace.svelte.ts';
	import { Button } from './ui/button/index.ts';
	import * as Popover from './ui/popover/index.ts';

	let { ws, t }: { ws: Workspace; t: TableEditing } = $props();

	const table = $derived(t.table);
	const columns = $derived(table.columns);
	const cell = $derived(t.cell);
	const draft = $derived(cell && t.draftOf(cell));
	const value = $derived(draft?.text ?? cell?.text ?? '');
	const ALIGN = {
		left: [TextAlignStart, 'Left'],
		center: [TextAlignCenter, 'Centre'],
		right: [TextAlignEnd, 'Right']
	} as const;
	const alignOf = (x: number) => columns[x]?.align ?? 'left';
	const chosen = $derived(columns.slice(t.box.x, t.box.x + t.box.w));

	let pane = $state<HTMLElement>();
	let grid = $state<HTMLElement>();
	let writer = $state<HTMLElement>();
	let area = $state<HTMLTextAreaElement>();
	let width = $state(0);
	let height = $state(0);
	/** What is written in is longer than its cell shows. */
	let big = $state(false);
	/** No column gets so wide that the others can't be seen. */
	const widest = $derived(Math.max(180, Math.floor((width - 76) / columns.length)));

	const tracks = $derived(`24px repeat(${columns.length}, fit-content(${widest}px)) 28px`);

	// another file, or no longer allowed to write
	$effect(() => {
		if (ws.file?.text !== t.text || ws.readOnly) untrack(() => ws.closeTable());
	});
	function done() {
		if (!t.leave()) return;
		ws.closeTable();
		ws.view?.focus();
	}

	// ---- the field ----

	const elementOf = (p: Point) =>
		grid?.querySelector<HTMLElement>(`[data-cell="${p.x},${p.y}"]`) ?? null;
	$effect(() => {
		if (!area || area.value === value) return;
		const at = moved(area.value, value, area.selectionStart);
		area.value = value;
		if (document.activeElement === area) area.setSelectionRange(at, at);
	});
	/** Over its cell, or larger if there is more in it. */
	$effect(() => {
		void [table, value, width, height, widest, draft];
		if (!cell || !writer || !area || !pane || t.several) return;
		const at = elementOf(cell);
		if (!at) return;
		big = at.scrollHeight > at.clientHeight + 1;
		const s = writer.style;
		const own = grid!.getBoundingClientRect();
		if (!big) {
			// (exactly as wide, or its lines would break elsewhere)
			const box = at.getBoundingClientRect();
			s.left = `${box.left - own.left}px`;
			s.top = `${box.top - own.top}px`;
			s.width = `${box.width}px`;
			s.height = 'auto';
			area.style.height = '0';
			area.style.height = `${Math.max(box.height, area.scrollHeight)}px`;
			area.scrollTop = 0;
			return;
		}
		// (the part of the pane that can be seen, in the grid's own places)
		const see = pane.getBoundingClientRect();
		const [left, top] = [see.left - own.left, see.top - own.top];
		const w = Math.min(500, see.width - 32);
		s.width = `${w}px`;
		s.height = 'auto';
		area.style.height = '0';
		const h = Math.min(area.scrollHeight, Math.max(120, see.height - 80));
		area.style.height = `${h}px`;
		s.left = `${Math.max(left + 8, Math.min(at.offsetLeft, left + see.width - w - 14))}px`;
		s.top = `${Math.max(top + 8, Math.min(at.offsetTop, top + see.height - h - 48))}px`;
	});
	// after a step to another cell
	$effect(() => {
		const { to } = t.caret;
		if (!grid || !area) return;
		if (t.several || t.away) return grid.focus({ preventScroll: true });
		untrack(() => {
			if (cell) elementOf(cell)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
			area!.focus({ preventScroll: true });
			const at = to === 'start' ? 0 : to === 'end' ? value.length : to;
			area!.setSelectionRange(at, at);
			area!.scrollTop = at ? area!.scrollTop : 0;
			show();
		});
	});
	const show = () => area && !t.several && t.show(area.selectionStart);
	$effect(() => {
		void table;
		untrack(show);
	});
	/** Cells that show only their first lines. */
	const long = (text: string) => (el: HTMLElement) => {
		void [text, width, widest];
		el.toggleAttribute('data-cut', el.scrollHeight > el.clientHeight + 1);
	};
	const mayBeLong = (text: string) => text.length > 40 || text.includes('\n');

	const heading = $derived.by(() => {
		if (!cell) return '';
		const head = table.header ? t.cellAt({ x: cell.x, y: 0 })?.text : '';
		const plain = head?.replace(/[*_$#\\]/g, '').trim();
		const name = plain && plain.length < 40 && cell.y ? plain : `Column ${cell.x + 1}`;
		return `${name}, row ${cell.y + 1}`;
	});
	function showInSource() {
		const pos = t.place(area?.selectionStart ?? 0) ?? t.table.from;
		const { file } = ws;
		if (!t.leave()) return;
		ws.closeTable();
		if (file) ws.goto('/' + file.path, pos);
	}

	// ---- keys ----

	const STEPS: Record<string, [dx: number, dy: number]> = {
		ArrowLeft: [-1, 0],
		ArrowRight: [1, 0],
		ArrowUp: [0, -1],
		ArrowDown: [0, 1]
	};
	/** Nothing more to go to in the field, in this direction. */
	function atEdge([dx, dy]: [number, number]) {
		if (!area) return true;
		const { selectionStart: from, selectionEnd: to, value } = area;
		// (a line more or less than what is seen is only known if there is just one)
		const one = !big && !value.includes('\n') && area.scrollHeight < 48;
		if (dy && one) return true;
		return dx + dy < 0 ? to === 0 : from === value.length;
	}
	function key(e: KeyboardEvent) {
		if (e.isComposing) return;
		const only = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
		const letter = e.key.toLowerCase();
		const step = STEPS[e.key];
		const field = !t.several && !t.away;
		if (only && !e.altKey && (letter === 'z' || (letter === 'y' && !mac)))
			t.undo(letter === 'y' || e.shiftKey);
		else if (only || e.altKey || e.ctrlKey || e.metaKey) return;
		// (rows, columns and "+" are buttons in the grid)
		else if ((e.target as HTMLElement).closest('button')) return;
		else if (e.key === 'Tab') {
			// (back from the first cell, or with several selected: to the buttons above)
			const { cells } = t.table;
			if (e.shiftKey && (t.several || cells[0] === t.cell)) return;
			t.select(t.at);
			t.next(e.shiftKey);
		} else if (e.key === 'Enter' && !e.shiftKey) {
			if (!field) t.select(t.at);
			else t.go(0, 1);
		} else if (e.key === 'Escape') {
			if (field) done();
			else t.select(t.at);
		} else if (step && e.shiftKey) {
			if (field && !atEdge(step)) return;
			t.extend(...step);
		} else if (step) {
			if (field && !atEdge(step)) return;
			if (field && area!.selectionStart !== area!.selectionEnd) return;
			const caret = step[0] > 0 ? 'start' : 'end';
			if (!t.go(...step, caret) && !field) t.select(t.at);
		} else if (t.away && (e.key.length === 1 || e.key === 'Delete' || e.key === 'Backspace')) {
			// (it was meant for a cell that is gone)
		} else if (!field && (e.key === 'Delete' || e.key === 'Backspace')) t.clear();
		else if (!field && e.key.length === 1) {
			// goes on in the first of them
			t.select(t.at);
			area?.focus({ preventScroll: true });
			return;
		} else return;
		e.preventDefault();
		e.stopPropagation();
	}

	// ---- copying and pasting ----

	function copy(e: ClipboardEvent, cut = false) {
		if (!t.several) return;
		e.preventDefault();
		e.clipboardData?.setData('text/plain', t.copy());
		if (cut) t.clear();
	}
	function paste(e: ClipboardEvent) {
		if (t.away) return e.preventDefault();
		const text = e.clipboardData?.getData('text/plain') ?? '';
		const rows = copied(e.clipboardData?.getData('text/html') ?? '', text);
		if (rows) {
			e.preventDefault();
			return t.paste(rows);
		}
		// cells of Typst: only the compiler can say
		const cells = /^\s*(\[|#?(table|grid)\s*[([])/.test(text) && /\]\s*,?\s*\[|\(/.test(text);
		if (!cells && !t.several) return;
		e.preventDefault();
		void ws.compiler
			?.steady(() => ws.compiler!.copiedCells(text))
			.then((rows) => {
				if (rows) return t.paste(rows);
				if (t.several) t.select(t.at);
				const { selectionStart: from, selectionEnd: to, value } = area!;
				area!.value = value.slice(0, from) + text + value.slice(to);
				area!.setSelectionRange(from + text.length, from + text.length);
				t.type(area!.value);
			});
	}

	// ---- the mouse ----

	const at = (e: PointerEvent): Point | null => {
		for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
			const on = (el as HTMLElement).dataset?.cell;
			if (on && grid?.contains(el)) {
				const [x, y] = on.split(',').map(Number);
				return { x, y };
			}
		}
		return null;
	};
	/** The letter that was clicked. */
	function letterAt(e: PointerEvent): number | 'end' {
		const p = document.caretPositionFromPoint?.(e.clientX, e.clientY);
		return p?.offsetNode.nodeType === Node.TEXT_NODE ? p.offset : 'end';
	}
	let selecting = false;
	function down(e: PointerEvent) {
		if (e.button !== 0) return;
		const target = e.target as HTMLElement;
		if (target === area) return void (selecting = !big);
		const p = target.closest('[data-cell]') && at(e);
		if (!p) return;
		e.preventDefault();
		if (e.shiftKey) t.select(t.at, p);
		else t.select(p, p, letterAt(e));
		selecting = true;
	}
	/** A row or column that is moved: which one, and where it would go. */
	let moving = $state<{ way: 'x' | 'y'; from: number; to: number; on: boolean; start: number }>();
	function lift(e: PointerEvent, way: 'x' | 'y', i: number) {
		if (e.button !== 0) return;
		moving = { way, from: i, to: i, on: false, start: way === 'x' ? e.clientX : e.clientY };
	}
	function move(e: PointerEvent) {
		if (!(e.buttons & 1)) {
			selecting = false;
			moving = undefined;
			return;
		}
		if (selecting) {
			const p = at(e);
			if (p && (p.x !== t.to.x || p.y !== t.to.y)) t.select(t.at, p);
			return;
		}
		if (!moving || table.shape || (moving.way === 'x' && table.widths)) return;
		const { way, start } = moving;
		const place = way === 'x' ? e.clientX : e.clientY;
		if (!moving.on && Math.abs(place - start) < 5) return;
		const heads = [...grid!.querySelectorAll<HTMLElement>(`[data-head^="${way}"]`)];
		const near = heads.findIndex((h) => {
			const b = h.getBoundingClientRect();
			return place < (way === 'x' ? b.right : b.bottom);
		});
		moving = { ...moving, on: true, to: near < 0 ? heads.length - 1 : near };
	}
	let dragged = false;
	function up() {
		selecting = false;
		const m = moving;
		moving = undefined;
		dragged = !!m?.on;
		if (dragged) setTimeout(() => (dragged = false));
		if (m?.on) void t.move(m.way, t.lane(m.way, m.from), t.lane(m.way, m.to));
	}
	const headOf = (way: 'x' | 'y', i: number) =>
		grid?.querySelector<HTMLElement>(`[data-head="${way}${i}"]`);
	const dropAt = $derived.by(() => {
		if (!moving?.on || moving.to === moving.from) return '';
		const { way, from, to } = moving;
		const h = headOf(way, to);
		if (!h || !grid) return '';
		const end = to > from;
		return way === 'x'
			? `left: ${h.offsetLeft + (end ? h.offsetWidth : 0) - 1}px; top: 0; bottom: 0; width: 3px`
			: `top: ${h.offsetTop + (end ? h.offsetHeight : 0) - 1}px; left: 0; right: 0; height: 3px`;
	});

	// ---- menus of rows and columns ----

	type Of = { way: 'x' | 'y'; i: number; lane: Lane };
	let menu = $state.raw<Of | null>(null);
	let wrong = $state<string | null>(null);
	function openMenu(way: 'x' | 'y', i: number) {
		if (dragged) return;
		wrong = null;
		if (way === 'x') t.select({ x: i, y: 0 }, { x: i, y: table.rows - 1 });
		else t.select({ x: 0, y: i }, { x: columns.length - 1, y: i });
		menu = { way, i, lane: t.lane(way, i) };
	}
	const close = () => (menu = null);
	const doing = (what: (lane: Lane) => unknown) => () => {
		const m = menu;
		close();
		if (m) void what(m.lane);
	};
	const of = $derived(menu?.way === 'x' ? columns[menu.lane() ?? menu.i] : undefined);
	const kind = $derived(
		!of?.width ? null : of.width === 'auto' ? 'auto' : /fr$/.test(of.width) ? 'share' : 'fixed'
	);
	const KINDS = [
		['auto', 'As needed', 'auto'],
		['share', 'Share', '1fr'],
		['fixed', 'Fixed', '3cm']
	] as const;
	async function setWidth(to: string) {
		const m = menu;
		if (!m) return;
		const why = await t.width(m.lane, to.trim());
		if (menu === m) wrong = why && 'That isn’t a width: 3cm, 40%, 2fr or auto';
	}
	const noShape = $derived(table.shape && WHY[table.shape]);
	const noColumns = $derived(noShape ?? (table.widths && WHY[table.widths]));

	// ---- others ----

	const others = $derived(
		ws.sync.here.at(t.text).flatMap((o) => {
			const c = table.cells.find((c) => c.at && c.at[0] <= o.pos && o.pos <= c.at[1]);
			return c ? [{ ...o, x: c.x, y: c.y }] : [];
		})
	);
	const other = (c: Cell) => others.find((o) => o.x === c.x && o.y === c.y);
	const inBox = $derived(new Set(t.several ? t.inBox : []));
</script>

<svelte:window onpointermove={move} onpointerup={up} />

{#snippet tool(
	Icon: Component,
	label: string,
	{ on = false, why = null, small = false }: { on?: boolean; why?: string | null; small?: boolean },
	run: () => unknown
)}
	<button
		class={[
			'flex h-7 min-w-7 items-center justify-center gap-1.75 rounded-[7px] font-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring',
			!small && 'px-2.25',
			on && 'bg-muted',
			why ? 'text-muted-foreground opacity-55' : 'hover:bg-muted'
		]}
		aria-label={label}
		aria-pressed={on}
		aria-disabled={!!why}
		title={why || label}
		onmousedown={(e) => e.preventDefault()}
		onclick={() => !why && run()}
	>
		<Icon class="size-3.75" />{#if !small}{label}{/if}
	</button>
{/snippet}
{#snippet entry(Icon: Component, label: string, why: string | null, run: () => void)}
	<button
		class={[
			'flex min-h-8.5 w-full items-center gap-2.5 rounded-[7px] px-2.5 text-left outline-none',
			why ? 'text-muted-foreground' : 'hover:bg-muted focus-visible:bg-muted'
		]}
		aria-disabled={!!why}
		title={why}
		onclick={() => !why && run()}
	>
		<Icon class="size-4 text-muted-foreground" />{label}
	</button>
{/snippet}

<section class="absolute inset-0 z-10 flex flex-col bg-background text-[13px]" aria-label="Table">
	<div class="flex h-11 shrink-0 items-center gap-2 border-b pr-2.5 pl-4">
		<b class="font-semibold">Table</b>
		<span class="truncate text-muted-foreground">
			{ws.file?.path}, line {t.line}{#if t.trouble}
				· {WHY[t.trouble]}{/if}
		</span>
		<span class="flex-1"></span>
		<Button variant="outline" class="h-7.5 rounded-lg px-3.25 text-[13px]" onclick={done}>
			Done
		</Button>
	</div>
	<div
		class="flex h-10 shrink-0 [scrollbar-width:none] items-center gap-0.5 overflow-x-auto border-b px-2.5"
		role="toolbar"
		aria-label="Table"
	>
		{#each Object.entries(ALIGN) as [to, [Icon, label]] (to)}
			{@render tool(
				Icon,
				label,
				{
					small: true,
					on: chosen.length > 0 && chosen.every((c) => c.align === to),
					why: table.aligns && WHY[table.aligns]
				},
				() => t.align(to as keyof typeof ALIGN)
			)}
		{/each}
		<i class="mx-1.5 h-4 w-px shrink-0 bg-line2"></i>
		{@render tool(
			TableCellsMerge,
			'Merge',
			{ why: noShape ?? (t.several ? null : 'Select several cells first') },
			() => t.merge()
		)}
		{@render tool(
			TableCellsSplit,
			'Split',
			{
				why:
					noShape ??
					(cell && cell.colspan * cell.rowspan > 1 ? null : 'Only a merged cell can be split')
			},
			t.split
		)}
		<i class="mx-1.5 h-4 w-px shrink-0 bg-line2"></i>
		{@render tool(PanelTop, 'Header row', { on: table.header > 0, why: noShape }, () =>
			t.header(!table.header)
		)}
	</div>
	<div
		bind:this={pane}
		bind:clientWidth={width}
		bind:clientHeight={height}
		class="relative min-h-0 flex-1 overflow-auto pt-3.5 pr-4 pb-24 pl-2"
	>
		<div
			bind:this={grid}
			class="cells"
			role="grid"
			tabindex="-1"
			aria-label="Cells of the table"
			aria-multiselectable="true"
			style:grid-template-columns={tracks}
			onpointerdown={down}
			onkeydown={key}
			oncopy={(e) => copy(e)}
			oncut={(e) => copy(e, true)}
			onpaste={paste}
		>
			{#each columns as c, x (x)}
				{const Icon = $derived(ALIGN[alignOf(x)][0])}
				<button
					class={['head col', x >= t.box.x && x < t.box.x + t.box.w && menu?.way === 'x' && 'on']}
					data-head="x{x}"
					style:grid-area="1 / {x + 2}"
					aria-label="Column {x + 1}"
					title="Column {x + 1}: a click for more, drag to move"
					onpointerdown={(e) => lift(e, 'x', x)}
					onclick={() => openMenu('x', x)}
				>
					<Icon class="size-3" />{c.width ?? 'code'}
				</button>
			{/each}
			{#each { length: table.rows } as _, y (y)}
				<button
					class={['head row', y === menu?.i && menu.way === 'y' && 'on']}
					data-head="y{y}"
					style:grid-area="{y + 2} / 1"
					aria-label="Row {y + 1}"
					title="Row {y + 1}: a click for more, drag to move"
					onpointerdown={(e) => lift(e, 'y', y)}
					onclick={() => openMenu('y', y)}
				>
					<GripVertical class="size-3" />
				</button>
			{/each}
			{#each table.cells as c (`${c.x},${c.y}`)}
				{const d = $derived(t.draftOf(c))}
				{const text = $derived(d?.text ?? c.text)}
				{const who = $derived(other(c))}
				<div
					role="gridcell"
					tabindex="-1"
					data-cell="{c.x},{c.y}"
					aria-selected={inBox.has(c)}
					class={[
						'cell',
						c.y < table.header && 'header',
						c.code && 'code',
						inBox.has(c) && 'chosen',
						c === cell && !t.away && 'at',
						d?.half && 'half',
						who && 'other'
					]}
					style:grid-area="{c.y + 2} / {c.x + 2} / span {c.rowspan} / span {c.colspan}"
					style:max-height="{c.rowspan * 91 + 1}px"
					style:text-align={alignOf(c.x)}
					style:--who={who && `var(--person-${who.color})`}
					{@attach mayBeLong(text) && long(text)}
				>
					{text}{text.endsWith('\n') ? ' ' : ''}
				</div>
				{#if who}
					<span
						class="who"
						style:grid-area="{c.y + 2} / {c.x + 2} / auto / span {c.colspan}"
						style:background="var(--person-{who.color})"
					>
						{who.display}
					</span>
				{/if}
			{/each}
			<button
				class="head add"
				style:grid-area="2 / {columns.length + 2} / span {Math.max(1, table.rows)}"
				style:margin-left="4px"
				aria-label="Add a column"
				aria-disabled={!!noColumns}
				title={noColumns ?? 'Add a column'}
				onclick={() => !noColumns && t.addColumn(() => t.table.columns.length - 1, true)}
			>
				<Plus class="size-3.25" />
			</button>
			<button
				class="head add"
				style:grid-area="{table.rows + 2} / 2 / auto / span {columns.length}"
				style:margin-top="4px"
				style:height="22px"
				aria-label="Add a row"
				aria-disabled={!!noShape}
				title={noShape ?? 'Add a row'}
				onclick={() => !noShape && t.addRow(() => Math.max(0, t.table.rows - 1), true)}
			>
				<Plus class="size-3.25" />
			</button>
			{#if dropAt}<i class="drop" style={dropAt}></i>{/if}
			<div
				bind:this={writer}
				class={[
					'writer',
					big && 'big',
					draft?.half && 'half',
					cell && cell.y < table.header && 'header',
					cell?.code && 'code'
				]}
				hidden={t.several || t.away || !cell}
			>
				<textarea
					bind:this={area}
					aria-label="Column {(cell?.x ?? 0) + 1}, row {(cell?.y ?? 0) + 1}"
					aria-invalid={!!draft?.half}
					spellcheck="false"
					autocomplete="off"
					style:text-align={big ? 'left' : alignOf(cell?.x ?? 0)}
					oninput={(e) => t.type(e.currentTarget.value)}
					onkeyup={show}
					onpointerup={show}></textarea>
				{#if big}
					<div class="flex h-8.5 items-center border-t pr-1.5 pl-3 font-sans text-xs font-normal">
						<span class="truncate text-muted-foreground">{heading}</span>
						<span class="flex-1"></span>
						<button
							class="h-6.5 shrink-0 rounded-md px-2 font-medium text-foreground hover:bg-muted"
							onclick={showInSource}
						>
							Show in the source
						</button>
					</div>
				{/if}
				{#if draft?.half}<span class="say" role="status">{draft.half}</span>{/if}
			</div>
		</div>
	</div>
</section>

{#if menu}
	{const { way, i } = $derived(menu)}
	<Popover.Root bind:open={() => true, (on) => !on && close()}>
		<Popover.Content
			customAnchor={headOf(way, i) ?? null}
			align="start"
			side="bottom"
			sideOffset={4}
			collisionPadding={8}
			class="calm-menu w-66 gap-0 p-1.25 text-[13px]"
			role="dialog"
			aria-label="{way === 'x' ? 'Column' : 'Row'} {i + 1}"
			onCloseAutoFocus={(e) => {
				e.preventDefault();
				if (t.several) grid?.focus({ preventScroll: true });
				else area?.focus({ preventScroll: true });
			}}
		>
			{#if way === 'x'}
				{@render entry(
					Plus,
					'Insert left',
					noColumns,
					doing((l) => t.addColumn(l, false))
				)}
				{@render entry(
					Plus,
					'Insert right',
					noColumns,
					doing((l) => t.addColumn(l, true))
				)}
				<hr class="mx-2 my-1.25" />
				<h4 class="px-2.5 pt-1.5 pb-1 text-xs font-semibold text-muted-foreground">Width</h4>
				<div
					class="flex gap-0.5 px-1.25 pb-1"
					role="radiogroup"
					aria-label="Width"
					title={table.widths ? WHY[table.widths] : undefined}
				>
					{#each KINDS as [k, label, to] (k)}
						<button
							role="radio"
							aria-checked={kind === k}
							disabled={!!table.widths}
							class={[
								'h-7.5 flex-1 rounded-[7px] whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:text-muted-foreground',
								kind === k ? 'bg-muted' : 'enabled:hover:bg-muted'
							]}
							onclick={() => kind !== k && setWidth(to)}
						>
							{label}
						</button>
					{/each}
				</div>
				{#if kind === 'share' || kind === 'fixed'}
					<input
						class="mx-2.5 mt-1 mb-2 h-7.5 rounded-[7px] bg-muted px-2.5 font-mono text-xs outline-none focus:ring-2 focus:ring-ring aria-invalid:ring-2 aria-invalid:ring-destructive"
						aria-label="Width"
						aria-invalid={!!wrong}
						spellcheck="false"
						value={of?.width}
						onchange={(e) => setWidth(e.currentTarget.value)}
						onkeydown={(e) => {
							if (e.key !== 'Enter') return;
							e.preventDefault();
							void setWidth(e.currentTarget.value);
						}}
					/>
				{/if}
				{#if wrong}<p class="px-2.5 pb-1.5 text-xs text-destructive" role="status">{wrong}</p>{/if}
				<hr class="mx-2 my-1.25" />
				{@render entry(
					Trash,
					'Remove column',
					noColumns ?? (columns.length < 2 ? WHY.last : null),
					doing(t.removeColumn)
				)}
			{:else}
				{@render entry(
					Plus,
					'Insert above',
					noShape,
					doing((l) => t.addRow(l, false))
				)}
				{@render entry(
					Plus,
					'Insert below',
					noShape,
					doing((l) => t.addRow(l, true))
				)}
				<hr class="mx-2 my-1.25" />
				{@render entry(
					Trash,
					'Remove row',
					noShape ?? (table.rows < 2 ? WHY.last : null),
					doing(t.removeRow)
				)}
			{/if}
		</Popover.Content>
	</Popover.Root>
{/if}

<style>
	.cells {
		position: relative;
		display: grid;
		width: max-content;
		outline: none;
		font:
			13px/1.55 ui-monospace,
			SFMono-Regular,
			Menlo,
			'JetBrains Mono',
			monospace;
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: center;
		border-radius: 5px;
		background: var(--panel);
		color: var(--muted-foreground);
		font: 11.5px/1 var(--font-sans);
		outline: none;
		touch-action: none;
	}
	.head:hover,
	.head:focus-visible {
		background: var(--muted);
		color: var(--foreground);
	}
	.head:focus-visible {
		box-shadow: 0 0 0 2px var(--ring);
	}
	.head[aria-disabled='true'] {
		opacity: 0.5;
	}
	.head.on {
		background: var(--foreground);
		color: var(--background);
	}
	.col {
		gap: 6px;
		min-width: 76px;
		height: 24px;
		margin: 0 1px 3px 0;
		padding: 0 6px;
		white-space: nowrap;
	}
	.row {
		width: 20px;
		margin: 0 3px 1px 0;
	}
	.row > :global(svg) {
		opacity: 0;
	}
	.row:is(:hover, :focus-visible, .on) > :global(svg) {
		opacity: 1;
	}
	.add {
		margin: 0 1px 1px 0;
	}
	.cell {
		--ground: var(--background);
		position: relative;
		min-height: 32px;
		margin: -1px 0 0 -1px;
		padding: 5px 9px;
		overflow: hidden;
		border: 1px solid var(--line2);
		background: var(--ground);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		cursor: text;
		user-select: none;
		outline: none;
	}
	.header {
		--ground: var(--panel);
		font-weight: 600;
	}
	.code {
		color: oklch(var(--code-l) 0.11 250);
	}
	.chosen {
		--ground: color-mix(in srgb, var(--foreground) 9%, var(--background));
	}
	.cell.other {
		z-index: 2;
		box-shadow: 0 0 0 2px var(--who);
	}
	.cell.half {
		z-index: 3;
		box-shadow: 0 0 0 2px var(--destructive);
	}
	.cell.at {
		z-index: 3;
		box-shadow: 0 0 0 2px var(--foreground);
	}
	.cell:global([data-cut])::after {
		content: '';
		position: absolute;
		inset: auto 0 0;
		height: 30px;
		background: linear-gradient(transparent, var(--ground));
	}
	.who {
		z-index: 6;
		align-self: start;
		justify-self: end;
		height: 17px;
		margin: -18px -2px 0 0;
		padding: 0 6px;
		border-radius: 4px 4px 0 0;
		color: var(--background);
		font: 600 11px/17px var(--font-sans);
		pointer-events: none;
	}
	.writer {
		position: absolute;
		z-index: 5;
		background: var(--background);
		box-shadow: 0 0 0 2px var(--foreground);
	}
	.writer[hidden] {
		display: none;
	}
	.writer.header:not(.big) {
		background: var(--panel);
	}
	.writer.half {
		box-shadow: 0 0 0 2px var(--destructive);
	}
	.writer textarea {
		display: block;
		width: 100%;
		height: 100%;
		padding: 6px 9.5px 6px 10px;
		overflow: hidden;
		resize: none;
		background: none;
		color: inherit;
		font: inherit;
		outline: none;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.writer.big {
		z-index: 8;
		border-radius: 4px;
		box-shadow:
			0 0 0 2px var(--foreground),
			0 14px 40px rgb(0 0 0 / 0.22);
		font-weight: 400;
	}
	.writer.big.half {
		box-shadow:
			0 0 0 2px var(--destructive),
			0 14px 40px rgb(0 0 0 / 0.22);
	}
	.writer.big textarea {
		padding: 9px 12px;
		overflow: auto;
	}
	.say {
		position: absolute;
		top: calc(100% + 7px);
		left: -2px;
		z-index: 6;
		width: 270px;
		padding: 8px 11px;
		border-radius: 9px;
		background: var(--popover);
		box-shadow:
			0 0 0 1px var(--border),
			0 8px 24px rgb(0 0 0 / 0.14);
		color: var(--foreground);
		font: 400 12.5px/1.45 var(--font-sans);
		text-align: left;
		white-space: normal;
		pointer-events: none; /* (it lies over other cells) */
	}
	.drop {
		position: absolute;
		z-index: 7;
		border-radius: 2px;
		background: var(--foreground);
		pointer-events: none;
	}
</style>
