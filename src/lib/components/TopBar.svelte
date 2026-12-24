<script lang="ts">
	import Archive from '@lucide/svelte/icons/archive';
	import Check from '@lucide/svelte/icons/check';
	import Copy from '@lucide/svelte/icons/copy';
	import Download from '@lucide/svelte/icons/download';
	import FileText from '@lucide/svelte/icons/file-text';
	import Lock from '@lucide/svelte/icons/lock';
	import Package from '@lucide/svelte/icons/package';
	import PanelLeft from '@lucide/svelte/icons/panel-left';
	import PanelRight from '@lucide/svelte/icons/panel-right';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Settings2 from '@lucide/svelte/icons/settings-2';
	import WifiOff from '@lucide/svelte/icons/wifi-off';
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { api, attempt, download, fileName, signIn } from '#lib/api.ts';
	import { prefs, remember } from '#lib/prefs.svelte.ts';
	import type { Workspace } from '#lib/workspace.svelte.ts';
	import AccountMenu from './AccountMenu.svelte';
	import MoreMenu from './app/MoreMenu.svelte';
	import RenameField from './app/RenameField.svelte';
	import Release from './Release.svelte';
	import Settings from './Settings.svelte';
	import { Button } from './ui/button/index.ts';
	import * as Menu from './ui/dropdown-menu/index.ts';

	let {
		ws,
		narrow,
		showFiles,
		keep
	}: {
		ws: Workspace;
		narrow: boolean;
		showFiles: () => void;
		/** Asks what to do with changes that can't be sent any more. */
		keep: () => void;
	} = $props();

	let renaming = $state(false);
	let settings = $state(false);
	let making = $state(false);
	const title = $derived(ws.info?.title ?? '');

	const kept = $derived(ws.sync.stored ? 'kept in this browser' : 'keep this tab open');
	const STATES = $derived({
		saved: [Check, 'Saved', 'Everything is on the server'],
		saving: [RefreshCw, 'Saving', 'On its way to the server'],
		offline: [WifiOff, `Offline, ${kept}`, 'Sent as soon as the server answers'],
		signin: [Lock, `Signed out, ${kept}`, 'Sent as soon as you are signed in again'],
		refused: [Lock, 'Read-only, you no longer have access', '']
	} as const);
	const [Icon, says, more] = $derived(STATES[ws.sync.status]);

	const pdf = () =>
		attempt(async () => {
			if (!ws.compiler) return;
			making = true;
			try {
				await ws.compiler.idle();
				if (!ws.compiler.pages.length) throw new Error('There are no pages yet');
				download(`${fileName(title)}.pdf`, await ws.compiler.pdf(), 'application/pdf');
				if (ws.compiler.problems.some((p) => p.severity === 'error'))
					toast('The PDF shows the last version without errors');
			} finally {
				making = false;
			}
		});
	const zip = () =>
		attempt(async () => {
			const { bytes, missing } = await ws.zip(true);
			download(`${fileName(title)}.zip`, bytes, 'application/zip');
			if (missing.length) toast(`Not in the ZIP, they can't be loaded: ${missing.join(', ')}`);
		});
	// ---- as a package ----

	let releasing = $state(false);
	const known = $derived(ws.isPackage && ws.sync.role !== null);
	// after every change, once it is on the server
	$effect(() => {
		if (!known || ws.compiler?.busy || ws.sync.status !== 'saved') return;
		const t = setTimeout(() => ws.loadPack().catch(() => {}), 700);
		return () => clearTimeout(t);
	});
	const last = $derived(ws.pack?.releases[0]?.version);
	const release = () =>
		attempt(async () => {
			await ws.loadPack();
			releasing = !!ws.pack;
		});
	const copy = () =>
		attempt(async () => {
			for (let i = 0; ws.sync.unsent && i < 50; i++) await new Promise((r) => setTimeout(r, 100));
			if (ws.sync.unsent) throw new Error('Not everything has been sent yet');
			const { id } = await api<{ id: string }>('POST', `/api/doc/${ws.sync.id}/copy`);
			if (ws.info?.folder) await api('PUT', `/api/doc/${id}/folder`, { folder: ws.info.folder });
			await goto(`/d/${id}`);
		});
</script>

<svelte:head><title>{title || 'Wolframe'}</title></svelte:head>
<svelte:window
	onkeydown={(e) => {
		if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's') return;
		e.preventDefault();
		toast(ws.sync.status === 'saved' ? 'Everything is saved, all by itself' : says, {
			id: 'saved'
		});
	}}
/>

<header class="flex h-15 shrink-0 items-center gap-1.5 border-b pr-4 pl-3 text-[13px]">
	{#if narrow}
		<Button variant="ghost" size="icon" title="Files" aria-label="Show files" onclick={showFiles}>
			<PanelLeft />
		</Button>
	{/if}
	<a
		href="/"
		title="All documents"
		aria-label="Documents"
		class="flex h-10 shrink-0 items-center gap-2.5 rounded-[10px] pr-2.5 pl-1.5 text-sm font-semibold hover:bg-muted"
	>
		<span class="grid size-7 place-items-center rounded-lg bg-muted">
			<FileText class="size-4" />
		</span>{#if !narrow}Documents{/if}
	</a>
	<span class="text-muted-foreground" aria-hidden="true">/</span>
	{#if renaming}
		<RenameField
			value={title}
			class="h-8.5 w-80 min-w-0 rounded-lg bg-muted px-2 text-sm font-medium outline-none focus:ring-2 focus:ring-ring"
			done={(t) => {
				renaming = false;
				if (t) void attempt(() => ws.setMeta({ title: t }));
			}}
		/>
	{:else if title}
		<button
			title="Rename"
			disabled={ws.readOnly}
			class="h-8.5 min-w-0 truncate rounded-lg px-2 text-sm font-medium enabled:hover:bg-muted"
			onclick={() => (renaming = true)}
		>
			{title}
		</button>
	{/if}
	<span class="flex-1"></span>
	<span
		role="status"
		title={more}
		class="mr-2 flex min-w-0 items-center gap-1.5 text-muted-foreground"
	>
		<Icon class="size-4 shrink-0" /><span class="truncate">{says}</span>
	</span>
	{#if ws.sync.status === 'signin'}
		<Button class="text-[13px]" onclick={signIn}>Sign in</Button>
	{:else if ws.sync.status === 'refused' && ws.sync.unsent}
		<Button class="text-[13px]" onclick={keep}>Keep my changes…</Button>
	{/if}
	{#if known}
		{#if last && ws.pack?.changed}
			<span
				class="mr-2 truncate text-muted-foreground max-lg:hidden"
				title="Documents that import {last} keep the released version"
			>
				Your changes aren't in {last}
			</span>
		{/if}
		<Button variant="outline" class="text-[13px]" onclick={release}><Package />Release…</Button>
	{/if}
	<Button variant="outline" class="text-[13px]" disabled={making} onclick={pdf}>
		<Download />PDF
	</Button>
	<MoreMenu>
		<Menu.Item onSelect={zip}><Archive />Download as ZIP</Menu.Item>
		<Menu.Item onSelect={copy}><Copy />Make a copy</Menu.Item>
		<Menu.Item onSelect={() => (settings = true)}><Settings2 />Document settings…</Menu.Item>
		<Menu.Separator />
		<Menu.Item closeOnSelect={false} onSelect={() => remember({ files: !prefs.files })}>
			<PanelLeft />File list<Menu.Shortcut>{prefs.files ? 'Shown' : 'Hidden'}</Menu.Shortcut>
		</Menu.Item>
		<Menu.Item closeOnSelect={false} onSelect={() => remember({ preview: !prefs.preview })}>
			<PanelRight />Preview<Menu.Shortcut>{prefs.preview ? 'Shown' : 'Hidden'}</Menu.Shortcut>
		</Menu.Item>
		<AccountMenu pages close={() => ws.close()} />
	</MoreMenu>
</header>
<Settings {ws} bind:open={settings} />
<Release {ws} bind:open={releasing} />
