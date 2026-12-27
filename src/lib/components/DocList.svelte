<script lang="ts">
	// The documents as a file browser: recent ones, folders, and a tile with the first page of each.
	import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
	import Archive from '@lucide/svelte/icons/archive';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Copy from '@lucide/svelte/icons/copy';
	import Download from '@lucide/svelte/icons/download';
	import FileText from '@lucide/svelte/icons/file-text';
	import Folder from '@lucide/svelte/icons/folder';
	import FolderInput from '@lucide/svelte/icons/folder-input';
	import FolderPlus from '@lucide/svelte/icons/folder-plus';
	import GitBranch from '@lucide/svelte/icons/git-branch';
	import LayoutTemplate from '@lucide/svelte/icons/layout-template';
	import LogOut from '@lucide/svelte/icons/log-out';
	import Package from '@lucide/svelte/icons/package';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Plus from '@lucide/svelte/icons/plus';
	import Search from '@lucide/svelte/icons/search';
	import Trash from '@lucide/svelte/icons/trash-2';
	import UserPlus from '@lucide/svelte/icons/user-plus';
	import Users from '@lucide/svelte/icons/users';
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api, attempt, count, Failed, LIBRARY, toTrash } from '#lib/api.ts';
	import { choose, say } from '#lib/choice.svelte.ts';
	import { news } from '#lib/feedback.svelte.ts';
	import { Library, MINE, placeOf, SHARED, type Place, type Spot } from '#lib/library.svelte.ts';
	import { Git } from '#lib/git.svelte.ts';
	import { leave } from '#lib/people.ts';
	import { prefs, remember } from '#lib/prefs.svelte.ts';
	import type { DocInfo, Hit } from '#lib/server/docs.ts';
	import type { OwnPackage, Status } from '#lib/server/own.ts';
	import type { Folder as FolderInfo } from '#lib/server/folders.ts';
	import { sendLeft } from '#lib/sync.ts';
	import { goneOn, when } from '#lib/when.ts';
	import AccountMenu from './AccountMenu.svelte';
	import MoreMenu from './app/MoreMenu.svelte';
	import RenameField from './app/RenameField.svelte';
	import Thumb from './app/Thumb.svelte';
	import CopyOf from './CopyOf.svelte';
	import FeedbackButton from './FeedbackButton.svelte';
	import FromTemplate from './FromTemplate.svelte';
	import GitWindow from './git/Git.svelte';
	import MoveTo, { type Moved } from './MoveTo.svelte';
	import NewPackage from './NewPackage.svelte';
	import NewTeam from './NewTeam.svelte';
	import Share from './Share.svelte';
	import Team from './Team.svelte';
	import { Button } from './ui/button/index.ts';
	import * as Menu from './ui/dropdown-menu/index.ts';

	const lib = new Library();
	$effect(() => {
		void lib.load();
		void send();
		const on = { [LIBRARY]: () => (void lib.load(), void send()), online: send, focus: send };
		for (const [e, fn] of Object.entries(on)) window.addEventListener(e, fn);
		return () => {
			clearTimeout(again);
			gone = true;
			for (const [e, fn] of Object.entries(on)) window.removeEventListener(e, fn);
		};
	});
	/** What was typed offline goes out from here too, not only from the document. */
	let sending = false;
	let gone = false;
	let again: ReturnType<typeof setTimeout>;
	async function send() {
		if (sending) return;
		sending = true;
		clearTimeout(again);
		const { sent, left } = await sendLeft(page.data.user.name).catch(() => ({ sent: 0, left: 0 }));
		sending = false;
		if (gone) return;
		if (sent) void lib.load();
		if (left) again = setTimeout(send, 30_000);
	}

	const inTrash = $derived(page.url.searchParams.has('trash'));
	const path = $derived(lib.pathTo(page.url.searchParams.get('folder')));
	const here = $derived(path.at(-1)?.id ?? null);
	const place = $derived.by((): Place => {
		if (here) return path[0].team ?? MINE;
		if (page.url.searchParams.has('shared')) return SHARED;
		return lib.team(page.url.searchParams.get('team') ?? '')?.id ?? MINE;
	});
	const team = $derived(lib.team(place));
	const folders = $derived(lib.foldersIn(place, here));
	const docs = $derived(inTrash ? lib.trashOf(place) : lib.docsIn(place, here));
	const mayPut = $derived(lib.mayPut(place));
	/** Where new documents go: here, or to the user's own if that isn't possible. */
	const goal = $derived<Spot>(mayPut ? { place, folder: here } : { place: MINE, folder: null });
	const into = $derived({ team: lib.team(goal.place)?.id, folder: goal.folder });
	const urlOf = (p: Place) => (p === MINE ? '/' : p === SHARED ? '/?shared' : `/?team=${p}`);

	/** One repository for all documents: the user's own, or those of the team that is open. */
	let git = $state.raw<{ git: Git; whose: string } | null>(null);
	const gitFor = $derived(!team ? 'my documents' : team.role === 'admin' ? team.name : null);
	function openGit() {
		const whose = gitFor!;
		// (the same one again: it may still be working)
		if (git?.git.team !== (team?.id ?? null)) {
			git?.git.leave();
			git = { git: new Git('/api/git', team?.id ?? null), whose };
		}
		void git!.git.open();
	}
	$effect(() => () => git?.git.leave());

	let menu = $state('');
	let renaming = $state('');
	let moving = $state<Moved | null>(null);
	let copying = $state(false);
	/** Choosing a document of the user's own for this team. */
	let bringing = $state(false);
	let sharing = $state.raw<DocInfo | null>(null);
	let teaming = $state(false);
	let people = $state<string | null>(null);
	let zipInput: HTMLInputElement;

	const change = (fn: () => Promise<unknown>) =>
		attempt(async () => {
			try {
				await fn();
			} finally {
				await lib.load(); // half of it may have worked
			}
		});

	// ---- search ----

	let q = $state('');
	let hits = $state.raw<Hit[]>([]);
	let chosen = $state(0);
	let searched = $state('');
	$effect(() => {
		const words = q.trim();
		if (!words) {
			searched = '';
			return;
		}
		let old = false;
		const t = setTimeout(
			() =>
				attempt(async () => {
					const r = await api<{ hits: Hit[] }>('GET', `/api/doc?q=${encodeURIComponent(words)}`);
					if (!old) [hits, chosen, searched] = [r.hits, 0, words];
				}),
			150
		);
		return () => {
			old = true;
			clearTimeout(t);
		};
	});
	function searchKey(e: KeyboardEvent) {
		if (e.key === 'Escape') q = '';
		else if (e.key === 'Enter' && searched === q.trim() && hits[chosen])
			void goto(`/d/${hits[chosen].id}`);
		else if (e.key === 'ArrowDown') chosen = Math.min(hits.length - 1, chosen + 1);
		else if (e.key === 'ArrowUp') chosen = Math.max(0, chosen - 1);
		else return;
		e.preventDefault();
	}

	// ---- new ones ----

	let packaging = $state(false);
	let templates = $state.raw<OwnPackage[] | null>(null);
	const make = (what: { package?: string; template?: string | boolean } = {}) =>
		attempt(async () => {
			const { id } = await api<{ id: string }>('POST', '/api/doc', { ...what, ...into });
			await goto(`/d/${id}`);
		});
	const blank = () => make();
	const fromTemplate = () =>
		attempt(async () => {
			templates = await api<OwnPackage[]>(
				'GET',
				`/api/packages/own${into.team ? `?team=${into.team}` : ''}`
			);
		});
	const copyOf = (id: string) =>
		attempt(async () => {
			const copy = await api<{ id: string }>('POST', `/api/doc/${id}/copy`, {
				team: into.team
			});
			if (into.folder) await api('PUT', `/api/doc/${copy.id}/folder`, { folder: into.folder });
			await goto(`/d/${copy.id}`);
		});
	async function newFolder() {
		const made = await attempt(() =>
			api<{ id: string }>('POST', '/api/folder', {
				name: 'New folder',
				parent: here,
				team: team?.id
			})
		);
		if (!made) return;
		await lib.load();
		renaming = made.id;
	}
	async function importZips(files: File[]) {
		let id = '';
		const { team, folder } = into;
		for (const f of files) {
			const title = encodeURIComponent(f.name.replace(/\.zip$/i, ''));
			try {
				({ id } = await api<{ id: string }>(
					'POST',
					`/api/import?title=${title}${team ? `&team=${team}` : ''}`,
					f
				));
				if (folder) await api('PUT', `/api/doc/${id}/folder`, { folder });
			} catch (e) {
				if (!(e instanceof Failed)) throw e;
				await say(
					`${f.name} was not imported`,
					`${e.message.replace(/\.?$/, '.')} Nothing was changed.`
				);
				id = '';
			}
		}
		if (files.length === 1 && id) await goto(`/d/${id}`);
		else await lib.load();
	}

	// ---- moving, by dragging or in the dialog ----

	let drag = $state<Moved | null>(null);
	/** What it would fall into: a folder's id, a place, or 'zip' for files from outside. */
	let over = $state('');
	let tip = $state({ x: 0, y: 0, text: '' });

	async function move(what: Moved, to: Spot) {
		if (what.from.place === to.place) {
			if (what.from.folder !== to.folder)
				await change(() =>
					what.kind === 'doc'
						? api('PUT', `/api/doc/${what.id}/folder`, { folder: to.folder })
						: api('PATCH', `/api/folder/${what.id}`, { parent: to.folder })
				);
			return;
		}
		if (await staysHere(what, to)) return;
		const team = lib.team(to.place)?.id ?? null;
		await change(async () => {
			await api('PUT', `/api/doc/${what.id}/owner`, { team });
			if (to.folder) await api('PUT', `/api/doc/${what.id}/folder`, { folder: to.folder });
		});
	}
	/** A released package keeps its name, so it can't change hands; a copy can be made there. */
	async function staysHere(what: Moved, to: Spot): Promise<boolean> {
		if (!lib.docs.find((d) => d.id === what.id)?.package) return false;
		const p = await attempt(() => api<Status | null>('GET', `/api/doc/${what.id}/package`));
		const last = p?.releases[0];
		if (!last) return p === undefined; // (undefined: it couldn't be asked)
		const name = last.name.split('/')[1];
		const where = lib.placeName(to.place);
		const ns = lib.team(to.place)?.ns ?? page.data.namespace;
		const ok = await choose(
			`“${what.name}” can't be moved`,
			[{ value: 'copy', label: `Put a copy in ${where}` }],
			`${name} ${last.version} is released as @${last.name}. In ${lib.team(to.place) ? 'the team' : 'your documents'} it would be called @${ns}/${name}, and documents that import it wouldn't find it any more.`
		);
		if (ok)
			await change(async () => {
				const c = await api<{ id: string }>('POST', `/api/doc/${what.id}/copy`, {
					team: lib.team(to.place)?.id
				});
				if (to.folder) await api('PUT', `/api/doc/${c.id}/folder`, { folder: to.folder });
			});
		return true;
	}
	const movedDoc = (d: DocInfo): Moved => ({
		kind: 'doc',
		id: d.id,
		name: d.title,
		from: { place: placeOf(d), folder: d.folder },
		out: d.role === 'owner'
	});
	const movedFolder = (f: FolderInfo): Moved => ({
		kind: 'folder',
		id: f.id,
		name: f.name,
		from: { place, folder: f.parent },
		out: false
	});
	const grab = (what: Moved) => ({
		draggable: mayPut && renaming !== what.id,
		ondragstart: (e: DragEvent) => {
			e.dataTransfer!.setData('text/plain', what.name); // Firefox drags nothing without
			e.dataTransfer!.effectAllowed = 'move';
			drag = what;
		},
		ondragend: () => (drag = null)
	});
	const target = (to: Spot) => ({
		ondragover: (e: DragEvent) => {
			if (!drag || drag.id === to.folder) return;
			if (drag.from.place !== to.place) {
				if (!drag.out || !lib.mayPut(to.place)) return;
			} else if (drag.from.folder === to.folder) return;
			e.preventDefault();
			over = to.folder ?? to.place;
			tip = { x: e.clientX, y: e.clientY, text: `Move to ${lib.nameOf(to)}` };
		},
		ondragleave: () => (over = ''),
		ondrop: (e: DragEvent) => {
			if (!drag || !over) return;
			e.preventDefault();
			over = '';
			void move(drag, to);
		}
	});
	const outside = (e: DragEvent) => !drag && !!e.dataTransfer?.types.includes('Files');

	async function removeFolder(f: FolderInfo) {
		const [d, n] = [
			lib.here.filter((x) => !x.guest && x.folder === f.id).length,
			lib.foldersIn(place, f.id).length
		];
		const what = [d && count(d, 'document'), n && count(n, 'folder')].filter(Boolean).join(' and ');
		const ok = await choose(
			`Delete the folder “${f.name}”?`,
			[{ value: 'ok', label: 'Delete folder' }],
			what
				? `Only the folder goes. Its ${what} ${d + n === 1 ? 'moves' : 'move'} up to ${lib.nameOf({ place, folder: f.parent })}.`
				: 'It is empty.'
		);
		if (ok) void change(() => api('DELETE', `/api/folder/${f.id}`));
	}
	const renameKey = (id: string) => (e: KeyboardEvent) => {
		if (e.key !== 'F2') return;
		e.preventDefault();
		renaming = id;
	};
	const rightClick = (id: string) => (e: MouseEvent) => {
		e.preventDefault();
		menu = id;
	};
	const FIELD =
		'h-5.5 w-full min-w-0 rounded-[3px] border border-ring bg-background px-1 text-[13px] font-medium outline-none';
	const crumb = 'rounded-md px-1 -mx-1 font-medium text-muted-foreground hover:text-foreground';
</script>

{#snippet mark(d: DocInfo)}
	{#if d.package}
		<Package class="-mt-0.5 mr-1.25 inline size-3.25 text-muted-foreground" />
	{/if}
	{#if d.shared && !d.guest}
		<Users class="-mt-0.5 mr-1.25 inline size-3.25 text-muted-foreground" aria-label="Shared" />
	{/if}
{/snippet}

<svelte:window
	onfocus={() => lib.load()}
	ondragover={(e) => {
		if (!outside(e)) return;
		e.preventDefault();
		over = 'zip';
	}}
	ondragleave={(e) => !e.relatedTarget && (over = '')}
	ondrop={(e) => {
		if (!outside(e)) return;
		e.preventDefault();
		over = '';
		void importZips([...e.dataTransfer!.files]);
	}}
/>

<header class="flex h-15 shrink-0 items-center gap-1.5 border-b pr-4 pl-3 text-[13px]">
	<a
		href="/"
		class="flex h-10 items-center gap-2.5 rounded-[10px] pr-2.5 pl-1.5 text-sm font-semibold hover:bg-muted"
	>
		<span class="grid size-7 place-items-center rounded-lg bg-muted">
			<FileText class="size-4" />
		</span>Documents
	</a>
	<span class="flex-1"></span>
	{#if page.data.commonplace}
		<Button variant="ghost" class="text-muted-foreground" href={page.data.commonplace}>
			Commonplace<ArrowUpRight />
		</Button>
	{/if}
	<Menu.Root>
		<Menu.Trigger>
			{#snippet child({ props })}<Button {...props} disabled={!lib.loaded}>
					<Plus />New
				</Button>{/snippet}
		</Menu.Trigger>
		<Menu.Content
			align="end"
			sideOffset={6}
			class="calm-menu w-auto min-w-57.5"
			onCloseAutoFocus={(e) => renaming && e.preventDefault()}
		>
			<Menu.Item onSelect={blank}><FileText />Blank document</Menu.Item>
			<Menu.Item onSelect={fromTemplate}><LayoutTemplate />From a template…</Menu.Item>
			<Menu.Item onSelect={() => (copying = true)}><Copy />Copy of a document…</Menu.Item>
			<Menu.Item onSelect={() => zipInput.click()}><Archive />Import a ZIP…</Menu.Item>
			<Menu.Separator />
			<Menu.Item onSelect={() => (packaging = true)}><Package />New package…</Menu.Item>
			{#if mayPut}
				<Menu.Item onSelect={newFolder}><FolderPlus />New folder</Menu.Item>
			{/if}
			<Menu.Item onSelect={() => (teaming = true)}><Users />New team…</Menu.Item>
		</Menu.Content>
	</Menu.Root>
	<FeedbackButton />
	<MoreMenu dot={news.fresh > 0}>
		{#if gitFor && lib.loaded}
			<Menu.Item onSelect={openGit}><GitBranch />Git for {gitFor}…</Menu.Item>
		{/if}
		<AccountMenu />
	</MoreMenu>
</header>
<input
	bind:this={zipInput}
	type="file"
	accept=".zip,application/zip"
	multiple
	class="hidden"
	aria-label="Import a ZIP"
	onchange={(e) => {
		const files = [...(e.currentTarget.files ?? [])];
		e.currentTarget.value = '';
		void importZips(files);
	}}
/>

{#snippet side(p: Place, Icon: typeof Users)}
	<a
		href={urlOf(p)}
		aria-current={place === p ? 'page' : undefined}
		class={[
			'flex h-8.5 items-center gap-2.5 rounded-lg px-2.5 hover:bg-muted aria-[current]:bg-muted aria-[current]:font-medium',
			over === p && 'bg-muted ring-[1.5px] ring-ring'
		]}
		{...p === SHARED ? {} : target({ place: p, folder: null })}
	>
		<Icon class="size-4 shrink-0 text-muted-foreground" />
		<span class="truncate">{lib.placeName(p)}</span>
	</a>
{/snippet}

<div class="flex min-h-0 flex-1">
	<nav
		aria-label="Places"
		class="w-56 shrink-0 overflow-auto border-r bg-panel px-2 py-3.5 text-[13px] max-md:w-40"
	>
		{@render side(MINE, FileText)}
		{@render side(SHARED, UserPlus)}
		<h2 class="mx-2.5 mt-4.5 mb-1.25 text-xs font-semibold text-muted-foreground">Teams</h2>
		{#each lib.teams as t (t.id)}{@render side(t.id, Users)}{/each}
		<button
			class="flex h-8.5 w-full items-center gap-2.5 rounded-lg px-2.5 text-muted-foreground hover:bg-muted"
			onclick={() => (teaming = true)}
		>
			<Plus class="size-4" />New team…
		</button>
	</nav>
	<main class="min-h-0 flex-1 overflow-auto p-6">
		<div class="mx-auto max-w-270">
			{#if lib.loaded && place === MINE && !inTrash && !lib.docs.length && !lib.folders.length}
				<div class="pt-52 text-center">
					<h1 class="mb-1.5 text-[17px] font-semibold">No documents yet</h1>
					<p class="mb-5 text-sm text-muted-foreground">
						Start with a blank one, or drop a ZIP of a Typst project here.
					</p>
					<Button variant="outline" onclick={() => zipInput.click()}>Import a ZIP…</Button>
					<Button class="ml-1" onclick={blank}>Blank document</Button>
				</div>
			{:else if lib.loaded}
				<label
					class="flex h-10 items-center gap-2.25 rounded-[10px] bg-muted px-3 text-sm text-muted-foreground"
				>
					<Search class="size-4" />
					<input
						type="search"
						aria-label="Search titles and text"
						placeholder="Search titles and text"
						class="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
						bind:value={q}
						onkeydown={searchKey}
					/>
				</label>
				{#if searched}
					<div class="mt-3.5">
						{#each hits as h, i (h.id)}
							<a
								href="/d/{h.id}"
								class={['block rounded-[9px] px-3 py-2.75', i === chosen && 'bg-muted']}
								onpointerenter={() => (chosen = i)}
							>
								<span class="flex items-baseline gap-3 text-sm">
									<b class="flex-1 truncate font-medium">{h.title}</b>
									<time class="text-[13px] text-muted-foreground">{when(h.edited)}</time>
								</span>
								{#if h.path}
									<span
										class="snippet mt-0.75 block text-[13px] leading-[1.55] text-muted-foreground"
									>
										<span class="mr-2 font-mono text-xs">{h.path}</span>
										<!-- eslint-disable-next-line svelte/no-at-html-tags (escaped by the server) -->
										{@html h.snippet}
									</span>
								{/if}
							</a>
						{:else}
							<p class="px-3 text-sm text-muted-foreground">Nothing found</p>
						{/each}
					</div>
				{:else}
					{#if place === MINE && !here && !inTrash && lib.here.length}
						<section aria-label="Recent">
							<h2 class="mt-5.5 mb-2.5 text-[13px] font-semibold">Recent</h2>
							<div class="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
								{#each lib.here.slice(0, 4) as d (d.id)}
									<a href="/d/{d.id}" class="card block">
										<Thumb doc={d} narrow class="h-37.5 rounded-t-[9px]" />
										<span class="block px-2.75 pt-2.25 pb-2.5">
											<b class="block truncate text-[13px] font-medium">
												{@render mark(d)}{d.title}
											</b>
											<span class="mt-px flex gap-2 text-xs text-muted-foreground">
												<span class="flex-1 truncate">
													{d.guest
														? d.ownerName
														: lib.nameOf({ place: placeOf(d), folder: d.folder })}
												</span>{when(d.edited)}
											</span>
										</span>
									</a>
								{/each}
							</div>
						</section>
					{/if}

					<div class="mt-5.5 mb-2 flex h-8.5 items-center">
						<h2 class="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold">
							{#if inTrash || here}
								<a
									href={urlOf(place)}
									class={[crumb, 'truncate', over === place && 'bg-muted']}
									{...target({ place, folder: null })}
								>
									{lib.placeName(place)}
								</a>
								{#each path.slice(0, -1) as f (f.id)}
									<ChevronRight class="size-3.5 shrink-0 text-muted-foreground" />
									<a
										href="/?folder={f.id}"
										class={[crumb, 'truncate', over === f.id && 'bg-muted']}
										{...target({ place, folder: f.id })}
									>
										{f.name}
									</a>
								{/each}
								<ChevronRight class="size-3.5 shrink-0 text-muted-foreground" />
								<span class="truncate">{inTrash ? 'Trash' : path.at(-1)?.name}</span>
							{:else}{lib.placeName(place)}{/if}
						</h2>
						<span class="flex-1"></span>
						{#if !inTrash}
							{#if team}
								<Button
									variant="ghost"
									class="text-[13px] text-muted-foreground"
									onclick={() => (people = team.id)}
								>
									<Users class="size-3.5" />People…
								</Button>
							{/if}
							<MoreMenu
								title="Sort"
								text={prefs.sort === 'title' ? 'Title' : 'Last edited'}
								class="text-muted-foreground"
							>
								<Menu.Item onSelect={() => remember({ sort: 'edited' })}>Last edited</Menu.Item>
								<Menu.Item onSelect={() => remember({ sort: 'title' })}>Title</Menu.Item>
							</MoreMenu>
							{#if place === MINE || team?.role === 'admin'}
								<Button
									variant="ghost"
									href={team ? `/?team=${team.id}&trash` : '/?trash'}
									class="text-[13px] text-muted-foreground"
								>
									<Trash class="size-3.5" />Trash
								</Button>
							{/if}
						{/if}
					</div>

					{#if !inTrash && folders.length}
						<div class="mb-3.5 grid grid-cols-2 gap-3.5 lg:grid-cols-4">
							{#each folders as f (f.id)}
								<div
									data-folder={f.id}
									class={[
										'card group relative flex h-11 items-center pr-3 text-[13px]',
										over === f.id && 'bg-muted ring-[1.5px] ring-ring',
										drag?.id === f.id && 'opacity-45'
									]}
									{...grab(movedFolder(f))}
									{...target({ place, folder: f.id })}
									oncontextmenu={mayPut ? rightClick(f.id) : undefined}
								>
									{#if renaming === f.id}
										<Folder class="mr-2.5 ml-3 size-4 shrink-0 text-muted-foreground" />
										<RenameField
											value={f.name}
											class={FIELD}
											done={(name) => {
												renaming = '';
												if (name) void change(() => api('PATCH', `/api/folder/${f.id}`, { name }));
											}}
										/>
									{:else}
										<a
											href="/?folder={f.id}"
											draggable="false"
											class="flex h-full min-w-0 flex-1 items-center gap-2.5 pl-3 font-medium"
											onkeydown={mayPut ? renameKey(f.id) : undefined}
										>
											<Folder class="size-4 shrink-0 text-muted-foreground" />
											<span class="flex-1 truncate">{f.name}</span>
											<small
												class={[
													'text-xs font-normal text-muted-foreground',
													mayPut && 'group-focus-within:opacity-0 group-hover:opacity-0',
													menu === f.id && 'opacity-0'
												]}
											>
												{count(lib.countIn(f.id), 'document')}
											</small>
										</a>
									{/if}
									{#if mayPut}
										<MoreMenu
											title="More"
											label="More for {f.name}"
											class="absolute top-1.5 right-1.5 h-7.5 min-w-7.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
											bind:open={() => menu === f.id, (o) => (menu = o ? f.id : '')}
										>
											<Menu.Item onSelect={() => (renaming = f.id)}>
												<Pencil />Rename<Menu.Shortcut>F2</Menu.Shortcut>
											</Menu.Item>
											<Menu.Item onSelect={() => (moving = movedFolder(f))}>
												<FolderInput />Move to…
											</Menu.Item>
											<Menu.Separator />
											<Menu.Item onSelect={() => removeFolder(f)}><Trash />Delete</Menu.Item>
										</MoreMenu>
									{/if}
								</div>
							{/each}
						</div>
					{/if}

					<div class="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-6">
						{#each docs as d (d.id)}
							<div
								data-doc={d.id}
								class={[
									'card group relative',
									menu === d.id && 'ring-1 ring-ring',
									drag?.id === d.id && 'opacity-45'
								]}
								{...inTrash ? {} : grab(movedDoc(d))}
								oncontextmenu={inTrash ? undefined : rightClick(d.id)}
							>
								{#snippet face()}
									<Thumb doc={d} class="h-42 rounded-t-[9px]" />
									<span class="block px-2.75 pt-2.25 pb-2.5">
										{#if renaming === d.id}
											<RenameField
												value={d.title}
												class={FIELD}
												done={(title) => {
													renaming = '';
													if (title) void change(() => api('PATCH', `/api/doc/${d.id}`, { title }));
												}}
											/>
										{:else}
											<b class="block truncate text-[13px] font-medium" title={d.title}>
												{@render mark(d)}{d.title}
											</b>
										{/if}
										<span class="mt-px flex gap-2 text-xs text-muted-foreground">
											{#if d.guest}<span class="flex-1 truncate">{d.ownerName}</span>{/if}
											<span class="truncate">
												{d.package && !d.guest ? 'Package · ' : ''}{inTrash
													? goneOn(d.deleted!)
													: when(d.edited)}
											</span>
										</span>
									</span>
								{/snippet}
								{#if inTrash}
									{@render face()}
									<Button
										variant="outline"
										class="mx-2.75 mb-2.75"
										onclick={() => change(() => api('POST', `/api/doc/${d.id}/restore`))}
									>
										Restore
									</Button>
								{:else}
									<a
										href="/d/{d.id}"
										draggable="false"
										class="block"
										onkeydown={d.role === 'read' ? undefined : renameKey(d.id)}
									>
										{@render face()}
									</a>
									<MoreMenu
										title="More"
										label="More for {d.title}"
										class="absolute top-1.5 right-1.5 bg-popover opacity-0 ring-1 ring-border group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
										bind:open={() => menu === d.id, (o) => (menu = o ? d.id : '')}
									>
										{#if d.role !== 'read'}
											<Menu.Item onSelect={() => (renaming = d.id)}>
												<Pencil />Rename<Menu.Shortcut>F2</Menu.Shortcut>
											</Menu.Item>
										{/if}
										{#if mayPut}
											<Menu.Item onSelect={() => (moving = movedDoc(d))}>
												<FolderInput />Move to…{#if d.role !== 'owner'}
													<Menu.Shortcut>in the team</Menu.Shortcut>
												{/if}
											</Menu.Item>
										{/if}
										{#if d.role === 'owner'}
											<Menu.Item onSelect={() => (sharing = d)}><UserPlus />Share…</Menu.Item>
										{/if}
										<Menu.Item
											onSelect={() =>
												change(async () => {
													const c = await api<{ id: string }>('POST', `/api/doc/${d.id}/copy`, {
														team: into.team
													});
													if (mayPut && d.folder)
														await api('PUT', `/api/doc/${c.id}/folder`, { folder: d.folder });
													else if (!mayPut) toast('The copy is in your documents');
												})}
										>
											<Copy />Make a copy{team && !mayPut ? ' of my own' : ''}
										</Menu.Item>
										<Menu.Item onSelect={() => location.assign(`/api/doc/${d.id}/zip`)}>
											<Download />Download as ZIP
										</Menu.Item>
										{#if d.role === 'owner'}
											<Menu.Separator />
											<Menu.Item onSelect={() => toTrash(d, lib.load)}><Trash />Delete</Menu.Item>
										{:else if d.guest}
											<Menu.Separator />
											<Menu.Item
												onSelect={async () => {
													if (await leave(d, page.data.user.name)) await lib.load();
												}}
											>
												<LogOut />Leave this document…
											</Menu.Item>
										{/if}
									</MoreMenu>
								{/if}
							</div>
						{/each}
					</div>
					{#if team && !here && !inTrash && !docs.length && !folders.length}
						<div class="pt-32 text-center">
							<h1 class="mb-1.5 text-[17px] font-semibold">Nothing in {team.name} yet</h1>
							<p class="mb-5 text-sm text-muted-foreground">
								Everything you make or put here belongs to the team.
							</p>
							{#if mayPut}
								<Button variant="outline" onclick={() => (bringing = true)}>
									Move a document here…
								</Button>
								<Button class="ml-1" onclick={blank}>Blank document</Button>
							{/if}
						</div>
					{:else if !docs.length && (inTrash || !folders.length)}
						<p class="text-[13px] text-muted-foreground">
							{inTrash ? 'The trash is empty' : 'Nothing in here yet'}
						</p>
					{/if}
				{/if}
			{/if}
		</div>
	</main>
</div>

{#if over === 'zip'}
	<div
		class="pointer-events-none fixed inset-x-4 top-19 bottom-4 z-10 grid place-content-center justify-items-center gap-1 rounded-[14px] border-[1.5px] border-dashed border-ring bg-background/90 text-center text-sm"
	>
		<b class="text-[15px] font-semibold">Drop to import</b>
		<span class="text-muted-foreground">A ZIP becomes a document of its own</span>
	</div>
{:else if over}
	<div class="tip" style="left: {tip.x + 14}px; top: {tip.y + 18}px">{tip.text}</div>
{/if}
{#if git}<GitWindow git={git.git} title="Git for {git.whose}" whose={git.whose} />{/if}
<MoveTo {lib} what={moving} {move} close={() => (moving = null)} />
<NewPackage
	open={packaging}
	ns={lib.team(goal.place)?.ns ?? page.data.namespace}
	create={(name, template) => make({ package: name, template })}
	close={() => (packaging = false)}
/>
<FromTemplate
	packages={templates}
	create={(template) => make({ template })}
	newPackage={() => (packaging = true)}
	close={() => (templates = null)}
/>
<CopyOf {lib} open={copying} create={copyOf} close={() => (copying = false)} />
<CopyOf
	{lib}
	open={bringing}
	title="Move a document to {team?.name}"
	label="Move"
	among={(d) => placeOf(d) === MINE}
	create={(id) => move(movedDoc(lib.docs.find((d) => d.id === id)!), { place, folder: null })}
	close={() => (bringing = false)}
/>
<Share
	doc={sharing}
	close={() => {
		sharing = null;
		void lib.load();
	}}
	left={() => {
		sharing = null;
		void lib.load();
	}}
/>
<NewTeam
	open={teaming}
	made={async (id) => {
		await lib.load();
		await goto(`/?team=${id}`);
	}}
	close={() => (teaming = false)}
/>
{#if people}
	<Team
		id={people}
		close={() => (people = null)}
		left={() => {
			people = null;
			void goto('/');
		}}
	/>
{/if}

<style>
	.card {
		border: 1px solid var(--border);
		border-radius: 10px;
		background: var(--background);
	}
	a.card:hover,
	.card:hover {
		border-color: var(--line2);
	}
	.snippet :global(mark) {
		border-radius: 3px;
		padding: 0 2px;
		background: color-mix(in srgb, var(--foreground) 14%, transparent);
		color: var(--foreground);
	}
</style>
