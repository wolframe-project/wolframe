<script lang="ts">
	// The open files, above the source.
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import PanelLeft from '@lucide/svelte/icons/panel-left';
	import X from '@lucide/svelte/icons/x';
	import { fileIcon } from '#lib/icons.ts';
	import type { FileEntry } from '#lib/project.ts';
	import { nameOf, parentOf } from '#lib/tree.ts';
	import type { Workspace } from '#lib/workspace.svelte.ts';
	import MoreMenu from './app/MoreMenu.svelte';
	import * as Menu from './ui/dropdown-menu/index.ts';

	let { ws, list, toggle }: { ws: Workspace; list: boolean; toggle: () => void } = $props();

	const open = $derived(
		ws.tabs.list.flatMap((id) => ws.files.find((f) => f.id === id) ?? ([] as FileEntry[]))
	);
	/** Where it is, if another one has the same name. */
	const where = (f: FileEntry) =>
		open.some((o) => o.id !== f.id && nameOf(o.path) === nameOf(f.path)) ? parentOf(f.path) : '';

	let run = $state<HTMLElement>();
	let width = $state(0);
	let drag = $state('');
	let over = $state(false);
	$effect(() => {
		void [width, open];
		over = !!run && run.scrollWidth > run.clientWidth + 1;
	});
	$effect(() => {
		void [width, over, ws.tabs];
		run
			?.querySelector(`[data-tab="${ws.open}"]`)
			?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	});
	const says = $derived(list ? 'Hide the file list' : 'Show the file list');

	function key(e: KeyboardEvent, id: string) {
		const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
		const at = ws.tabs.list.indexOf(id);
		if (e.key === 'Delete') ws.shut(id);
		else if (step && ws.tabs.list[at + step]) ws.open = ws.tabs.list[at + step];
		else return;
		e.preventDefault();
		requestAnimationFrame(() =>
			run?.querySelector<HTMLElement>(`[data-tab="${ws.open}"] [role=tab]`)?.focus()
		);
	}
</script>

<svelte:window ondragend={() => (drag = '')} />

<div class="flex h-9 shrink-0 border-b bg-panel text-[13px]">
	<button
		class="grid w-9 shrink-0 place-items-center border-r text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
		title={says}
		aria-label={says}
		onclick={toggle}
	>
		<PanelLeft class="size-4" />
	</button>
	<div
		bind:this={run}
		bind:clientWidth={width}
		role="tablist"
		aria-label="Open files"
		class="flex min-w-0 flex-1 [scrollbar-width:none] overflow-x-auto overflow-y-hidden"
		onwheel={(e) => {
			// a mouse has no wheel to the side
			if (!e.deltaX && !e.ctrlKey) run!.scrollLeft += e.deltaY;
		}}
	>
		{#each open as f (f.id)}
			{const Icon = $derived(fileIcon(f))}
			{const on = $derived(f.id === ws.open)}
			{const people = $derived(ws.sync.here.in(new Set([f.id])))}
			<!-- svelte-ignore a11y_no_static_element_interactions (the keys are on the button inside) -->
			<div
				data-tab={f.id}
				class={[
					'group/tab flex h-9 shrink-0 items-center border-r pr-1.5',
					on
						? 'bg-background font-medium shadow-[0_1px_0_var(--background)]'
						: 'text-muted-foreground hover:text-foreground',
					drag === f.id && 'opacity-45'
				]}
				draggable="true"
				ondragstart={(e) => {
					// (nothing the editor would take as text)
					e.dataTransfer!.setData('application/x-wolframe-tab', f.id);
					e.dataTransfer!.effectAllowed = 'move';
					drag = f.id;
				}}
				ondragover={(e) => drag && e.preventDefault()}
				ondragenter={() => drag && drag !== f.id && ws.moveTab(drag, f.id)}
				ondrop={(e) => drag && e.preventDefault()}
				onmousedown={(e) => e.button === 1 && e.preventDefault()}
				onauxclick={(e) => e.button === 1 && ws.shut(f.id)}
			>
				<button
					role="tab"
					aria-selected={on}
					tabindex={on ? 0 : -1}
					title={f.path}
					class="flex h-full items-center gap-1.75 pr-1.75 pl-3 whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
					onclick={() => (ws.open = f.id)}
					ondblclick={() => ws.keep(f.id)}
					onkeydown={(e) => key(e, f.id)}
				>
					<Icon class="size-3.5 shrink-0 text-muted-foreground" />
					<span class={f.id === ws.tabs.preview ? 'italic' : ''}>{nameOf(f.path)}</span>
					{#if where(f)}
						<small class="text-[11.5px] font-normal text-muted-foreground">{where(f)}</small>
					{/if}
					{#each people as p (p.user)}
						<i
							role="img"
							aria-label="Here: {p.display}"
							title={p.display}
							class="size-2 shrink-0 rounded-full"
							style="background: var(--person-{p.color})"
						></i>
					{/each}
				</button>
				<button
					title="Close"
					aria-label="Close {f.path}"
					tabindex={on ? 0 : -1}
					class={[
						'grid size-5.5 place-items-center rounded-[5px] text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
						open.length < 2 ? 'invisible' : !on && 'opacity-0 group-hover/tab:opacity-100'
					]}
					onclick={() => ws.shut(f.id)}
				>
					<X class="size-3.25" />
				</button>
			</div>
		{/each}
	</div>
	{#if over}
		<div class="grid w-9 shrink-0 place-items-center border-l">
			<MoreMenu title="All open files" class="size-8 min-w-8 px-0">
				{#snippet icon()}<ChevronDown class="size-4" />{/snippet}
				{#each open as f (f.id)}
					{const Icon = $derived(fileIcon(f))}
					<Menu.Item class={f.id === ws.open ? 'bg-muted' : ''} onSelect={() => (ws.open = f.id)}>
						<Icon />{nameOf(f.path)}
						{#if where(f)}<Menu.Shortcut>{where(f)}</Menu.Shortcut>{/if}
					</Menu.Item>
				{/each}
				<Menu.Separator />
				<Menu.Item onSelect={() => ws.shutOthers()}><X />Close all others</Menu.Item>
			</MoreMenu>
		</div>
	{/if}
</div>
