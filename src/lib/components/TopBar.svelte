<script lang="ts">
	import Archive from '@lucide/svelte/icons/archive';
	import Check from '@lucide/svelte/icons/check';
	import CircleQuestionMark from '@lucide/svelte/icons/circle-question-mark';
	import Copy from '@lucide/svelte/icons/copy';
	import Download from '@lucide/svelte/icons/download';
	import Eye from '@lucide/svelte/icons/eye';
	import FileText from '@lucide/svelte/icons/file-text';
	import GitBranch from '@lucide/svelte/icons/git-branch';
	import HistoryIcon from '@lucide/svelte/icons/history';
	import ListTree from '@lucide/svelte/icons/list-tree';
	import Lock from '@lucide/svelte/icons/lock';
	import LogOut from '@lucide/svelte/icons/log-out';
	import MessageSquareWarning from '@lucide/svelte/icons/message-square-warning';
	import Package from '@lucide/svelte/icons/package';
	import PanelLeft from '@lucide/svelte/icons/panel-left';
	import PanelRight from '@lucide/svelte/icons/panel-right';
	import PresentationIcon from '@lucide/svelte/icons/presentation';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Search from '@lucide/svelte/icons/search';
	import Settings2 from '@lucide/svelte/icons/settings-2';
	import SpellCheck from '@lucide/svelte/icons/spell-check';
	import Table2 from '@lucide/svelte/icons/table-2';
	import TextAlignStart from '@lucide/svelte/icons/text-align-start';
	import TextQuote from '@lucide/svelte/icons/text-quote';
	import UserPlus from '@lucide/svelte/icons/user-plus';
	import StickyNote from '@lucide/svelte/icons/sticky-note';
	import WifiOff from '@lucide/svelte/icons/wifi-off';
	import { untrack, type Component } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api, attempt, download, fileName, signIn } from '#lib/api.ts';
	import { format } from '#lib/editor/format.ts';
	import { inTable } from '#lib/editor/intable.ts';
	import { feedback, news } from '#lib/feedback.svelte.ts';
	import { Git } from '#lib/git.svelte.ts';
	import { leave } from '#lib/people.ts';
	import { prefs, remember } from '#lib/prefs.svelte.ts';
	import { present } from '#lib/presenting.ts';
	import { isTouying, newNote } from '#lib/speak.ts';
	import type { Workspace } from '#lib/workspace.svelte.ts';
	import AccountMenu from './AccountMenu.svelte';
	import Avatar from './app/Avatar.svelte';
	import MoreMenu from './app/MoreMenu.svelte';
	import RenameField from './app/RenameField.svelte';
	import FeedbackButton from './FeedbackButton.svelte';
	import GitWindow from './git/Git.svelte';
	import QuickOpen, { type Command } from './QuickOpen.svelte';
	import Release from './Release.svelte';
	import Settings from './Settings.svelte';
	import Share from './Share.svelte';
	import { Button } from './ui/button/index.ts';
	import * as Menu from './ui/dropdown-menu/index.ts';

	let {
		ws,
		narrow,
		list,
		toggleList,
		findAll,
		help,
		toggleHelp,
		keep
	}: {
		ws: Workspace;
		narrow: boolean;
		/** The list of files is shown. */
		list: boolean;
		toggleList: () => void;
		findAll: () => void;
		/** The help is shown. */
		help: boolean;
		toggleHelp: () => void;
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
	/** Of a team the user is in. */
	const team = $derived(ws.info?.guest ? null : (ws.info?.team ?? null));
	const [Icon, says, more] = $derived(
		ws.sync.role === 'read' && ws.sync.status === 'saved'
			? ([
					Eye,
					'You can only read',
					ws.info
						? `Ask ${ws.info.team ? `an admin of ${ws.info.ownerName}` : ws.info.ownerName} if you need to write`
						: ''
				] as const)
			: ws.sync.lowered
				? ([Eye, 'You can only read now', 'Your last changes were not sent before that'] as const)
				: STATES[ws.sync.status]
	);
	let sharing = $state(false);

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
	const history = async () => {
		// so that what was typed last is in it
		for (let i = 0; ws.sync.unsent && i < 20; i++) await new Promise((r) => setTimeout(r, 100));
		await goto(`/d/${ws.sync.id}/history`);
	};
	/** A copy goes where the document is, if the user may put something there. */
	const putTeam = $derived(team && ws.sync.role !== 'read' ? team : undefined);
	const copy = () =>
		attempt(async () => {
			for (let i = 0; ws.sync.unsent && i < 50; i++) await new Promise((r) => setTimeout(r, 100));
			if (ws.sync.unsent) throw new Error('Not everything has been sent yet');
			const { id } = await api<{ id: string }>('POST', `/api/doc/${ws.sync.id}/copy`, {
				team: putTeam
			});
			if (ws.info?.folder && (putTeam || ws.info.owner === page.data.user.name))
				await api('PUT', `/api/doc/${id}/folder`, { folder: ws.info.folder });
			await goto(`/d/${id}`);
		});

	// ---- Git ----

	// svelte-ignore state_referenced_locally (another document has another top bar)
	const git = new Git(`/api/doc/${ws.sync.id}/git`, null, async () => {
		for (let i = 0; ws.sync.unsent && i < 50; i++) await new Promise((r) => setTimeout(r, 100));
		return !ws.sync.unsent;
	});
	$effect(() => {
		ws.sync.ongit = git.changed;
		return () => {
			ws.sync.ongit = () => {};
			git.leave();
		};
	});
	const writes = $derived(!!ws.sync.role && !ws.readOnly);
	$effect(() => {
		if (!writes || ws.sync.status !== 'saved') return;
		const { dot } = untrack(() => git);
		if (!dot) return void git.refresh();
		// (once something waits, more changes nothing)
		if (!dot.connected || dot.waits) return;
		const t = setTimeout(git.refresh, 2000);
		return () => clearTimeout(t);
	});
	const connected = $derived(writes && !!git.dot?.connected);
	const mayGit = $derived(writes && (connected || ws.sync.role === 'owner'));

	// ---- what can be done: in the menu, and in quick open ----

	const command = (label: string, Icon: unknown, run: () => void): Command => ({
		label,
		Icon: Icon as Component,
		run
	});
	const canShare = $derived(!!ws.info && !!ws.sync.role);
	// ---- slides ----

	const slides = $derived(!!ws.compiler?.presentable);
	const start = () => present(ws.sync.id);
	/** Where the cursor is: asked for ahead, a window may only be opened by the click itself. */
	let cursorPage = 0;
	$effect(() => {
		const { selection, compiler } = ws;
		if (!slides || !selection || !compiler || compiler.busy) return;
		const f = ws.files.find((f) => f.id === selection.id);
		const t = setTimeout(async () => {
			// a note isn't printed anywhere: then the last thing before it that is
			let pos = selection.ranges[0][0];
			const text = f?.text?.toString() ?? '';
			for (let i = 0; f && i < 30 && pos >= 0 && !compiler.busy; i++) {
				const found = await compiler.fromCursor('/' + f.path, pos);
				if (found?.length) return void (cursorPage = found[0].page);
				pos = text.lastIndexOf('\n', pos - 1);
				if (pos <= 0) return;
			}
		}, 200);
		return () => clearTimeout(t);
	});
	async function note() {
		const { view, file, compiler } = ws;
		if (!view || !file || !compiler) return;
		const { head } = view.state.selection.main;
		const code = (await compiler.mode('/' + file.path, head)) === 'code';
		if (ws.view !== view || ws.file !== file || view.state.selection.main.head !== head) return;
		const { edit, at } = newNote(view.state, isTouying(ws.sync.doc), code);
		ws.change([edit], 'note');
		view.dispatch({ selection: { anchor: at }, scrollIntoView: true });
		view.focus();
	}
	const inMenu = $derived([
		...(slides ? [] : [command('Present', PresentationIcon, start)]),
		...(ws.sync.role && !ws.readOnly ? [command('History', HistoryIcon, history)] : []),
		...(mayGit ? [command('Git…', GitBranch, () => void git.open())] : []),
		command('Download as ZIP', Archive, zip),
		command(`Make a copy${team && !putTeam ? ' of my own' : ''}`, Copy, copy),
		command('Document settings…', Settings2, () => (settings = true))
	]);
	const tools = () => {
		const { view, selection } = ws;
		const here = selection && view && inTable(view.state.doc.toString(), selection.ranges[0][0]);
		return [
			command('Format this file', TextAlignStart, () => void format(ws, true)),
			...(here ? [command('Edit table…', Table2, () => void ws.editTable())] : []),
			command('Insert a table…', Table2, () => ws.insertTable()),
			command('Insert a speaker note', StickyNote, note)
		];
	};
	const commands = $derived.by(() => {
		const presenting = [
			...(slides ? [command('Present', PresentationIcon, start)] : []),
			command('Present from this slide', PresentationIcon, () => present(ws.sync.id, cursorPage))
		];
		const zipAt = inMenu.findIndex((c) => c.Icon === (Archive as Component)) + 1;
		const seen = (on: boolean) => (on ? 'Hide' : 'Show');
		return [
			...(making ? [] : [command('Download the PDF', Download, pdf)]),
			...inMenu.slice(0, slides ? 0 : 1),
			...presenting,
			...inMenu.slice(slides ? 0 : 1, zipAt),
			...(canShare ? [command('Share…', UserPlus, () => (sharing = true))] : []),
			command('Find in all files', Search, findAll),
			...(ws.readOnly ? [] : [command('Find a source…', TextQuote, () => ws.cite())]),
			...(ws.readOnly || !ws.file?.path.endsWith('.typ') ? [] : tools()),
			command(`${seen(list)} the file list`, PanelLeft, toggleList),
			command(`${seen(prefs.preview)} the preview`, PanelRight, () =>
				remember({ preview: !prefs.preview })
			),
			command(`${seen(prefs.outline)} the outline`, ListTree, () =>
				remember({ outline: !prefs.outline })
			),
			...(ws.readOnly
				? []
				: [
						command(`${seen(prefs.spelling)} spelling mistakes`, SpellCheck, () =>
							remember({ spelling: !prefs.spelling })
						)
					]),
			...inMenu.slice(zipAt),
			...(known ? [command('Release…', Package, release)] : []),
			command(help ? 'Close the help' : 'Help', CircleQuestionMark, toggleHelp),
			...(page.data.feedback
				? [command('Send feedback…', MessageSquareWarning, feedback.show)]
				: [])
		];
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
	{#if team && !narrow}
		<a
			href="/?team={team}"
			class="flex h-8.5 min-w-0 items-center truncate rounded-lg px-2 text-sm font-medium text-muted-foreground hover:bg-muted"
		>
			{ws.info?.ownerName}
		</a>
		<span class="text-muted-foreground" aria-hidden="true">/</span>
	{/if}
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
	{#if ws.sync.here.people.length}
		<div
			role="group"
			aria-label="Here now: {ws.sync.here.people.map((p) => p.display).join(', ')}"
			class="mr-1.5 flex gap-1"
		>
			{#each ws.sync.here.people as p (p.user)}<Avatar name={p.display} color={p.color} />{/each}
		</div>
	{/if}
	{#if ws.sync.status === 'signin'}
		<Button class="text-[13px]" onclick={signIn}>Sign in</Button>
	{:else if ws.sync.status === 'refused' && ws.sync.unsent}
		<Button class="text-[13px]" onclick={keep}>Keep my changes…</Button>
	{/if}
	{#if slides}
		<Button variant="outline" class="text-[13px]" onclick={start}>
			<PresentationIcon />Present
		</Button>
	{/if}
	{#if canShare}
		<Button
			data-tour="share"
			variant="outline"
			class="text-[13px]"
			onclick={() => (sharing = true)}
		>
			<UserPlus />Share…
		</Button>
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
	{#if connected}
		<button
			title={git.dot?.waits
				? 'Git: something isn’t committed or pushed yet'
				: 'Git: everything is pushed'}
			aria-label="Git{git.dot?.waits ? ', something waits' : ''}"
			aria-expanded={git.view !== null}
			class="relative grid size-8.5 shrink-0 place-items-center rounded-lg text-muted-foreground outline-hidden hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-muted aria-expanded:text-foreground"
			onclick={() => void git.open()}
		>
			<GitBranch class="size-4" />
			{#if git.dot?.waits}
				<span
					data-dot
					class="absolute top-1.5 right-1.5 size-2 rounded-full bg-(--person-0) ring-2 ring-background"
				></span>
			{/if}
		</button>
	{/if}
	<button
		data-tour="help"
		title="Help (F1)"
		aria-label="Help"
		aria-expanded={help}
		class="grid size-8.5 shrink-0 place-items-center rounded-lg text-muted-foreground outline-hidden hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-muted aria-expanded:text-foreground"
		onmousedown={(e) => e.preventDefault()}
		onclick={toggleHelp}
	>
		<CircleQuestionMark class="size-4" />
	</button>
	<FeedbackButton />
	<MoreMenu dot={news.fresh > 0} tour="more">
		{#each inMenu as { label, Icon, run } (label)}
			<Menu.Item onSelect={run}><Icon />{label}</Menu.Item>
		{/each}
		<Menu.Separator />
		<Menu.Item closeOnSelect={false} onSelect={() => remember({ files: !prefs.files })}>
			<PanelLeft />File list<Menu.Shortcut>{prefs.files ? 'Shown' : 'Hidden'}</Menu.Shortcut>
		</Menu.Item>
		<Menu.Item closeOnSelect={false} onSelect={() => remember({ preview: !prefs.preview })}>
			<PanelRight />Preview<Menu.Shortcut>{prefs.preview ? 'Shown' : 'Hidden'}</Menu.Shortcut>
		</Menu.Item>
		{#if !ws.readOnly}
			<Menu.Item closeOnSelect={false} onSelect={() => remember({ spelling: !prefs.spelling })}>
				<SpellCheck />Spelling<Menu.Shortcut>{prefs.spelling ? 'On' : 'Off'}</Menu.Shortcut>
			</Menu.Item>
		{/if}
		{#if ws.info?.guest && ws.sync.role}
			<Menu.Separator />
			<Menu.Item
				onSelect={async () => {
					if (await leave(ws.info!, page.data.user.name)) await goto('/');
				}}
			>
				<LogOut />Leave this document…
			</Menu.Item>
			<Menu.Separator />
		{/if}
		<AccountMenu pages close={() => ws.close()} />
	</MoreMenu>
</header>
<QuickOpen {ws} {commands} />
<Settings {ws} bind:open={settings} />
<GitWindow {git} doc={title} back={() => ws.view?.focus()} />
<Share
	doc={sharing && ws.info ? { ...ws.info, role: ws.sync.role ?? ws.info.role } : null}
	close={() => (sharing = false)}
	left={() => goto('/')}
/>
<Release {ws} bind:open={releasing} />
