<script lang="ts">
	import FileText from '@lucide/svelte/icons/file-text';
	import PanelLeft from '@lucide/svelte/icons/panel-left';
	import Undo2 from '@lucide/svelte/icons/undo-2';
	import { mode } from 'mode-watcher';
	import { untrack } from 'svelte';
	import { toast } from 'svelte-sonner';
	import type * as Y from 'yjs';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { attempt, count, Failed } from '#lib/api.ts';
	import Grip from '#lib/components/app/Grip.svelte';
	import BringBack from '#lib/components/BringBack.svelte';
	import FeedbackButton from '#lib/components/FeedbackButton.svelte';
	import Changes from '#lib/components/Changes.svelte';
	import Preview from '#lib/components/Preview.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import Versions from '#lib/components/Versions.svelte';
	import { hereIs } from '#lib/feedback.svelte.ts';
	import { doLater, whatChanges } from '#lib/history.ts';
	import { Past, type Shown } from '#lib/past.svelte.ts';
	import { prefs, remember } from '#lib/prefs.svelte.ts';
	import type { Version } from '#lib/server/history.ts';
	import { moment, time } from '#lib/when.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let past = $state.raw<Past>();
	const user = $derived(data.user.name);
	const id = $derived(page.params.id!);
	$effect(() => {
		const [u, i] = [user, id];
		const p = untrack(() => new Past(u, i));
		past = p;
		void open(p);
		return () => void p.close();
	});
	async function open(p: Past) {
		try {
			await p.load();
			if (p === past && p.versions?.length) await p.look(p.versions[0].seq);
		} catch (e) {
			if (p !== past) return;
			const status = e instanceof Failed ? e.status : null;
			if (status === 403) {
				toast('Only people who can write see the history');
				await goto(`/d/${p.id}`, { replaceState: true });
			} else if (status === 404) {
				toast("This document doesn't exist, or you have no access to it");
				await goto('/', { replaceState: true });
			} else await attempt(() => Promise.reject(e));
		}
	}

	const title = $derived(past?.info?.title ?? '');
	const version = $derived(past?.version);
	/** Nothing to compare: it has just been made. */
	const none = $derived(
		past?.versions?.length === 0 ||
			(past?.versions?.length === 1 && !version?.name && !version?.released.length)
	);

	$effect(() =>
		hereIs({
			place: () => ({
				page: 'History',
				doc: id,
				rows: [
					['Document', `“${title}”`],
					['Version', version ? `${moment(version.at)}, number ${version.seq}` : 'none'],
					...(past?.file ? [['Open', past.file.path] as [string, string]] : [])
				]
			})
		})
	);

	// ---- bringing back ----

	let asking = $state.raw<{ version: Version; old: Y.Doc } | null>(null);
	const ask = (version: Version) =>
		attempt(async () => (asking = { version, old: await past!.state(version.seq) }));
	async function all() {
		const { version, old } = asking!;
		asking = null;
		doLater({
			doc: id,
			seq: version.seq,
			old,
			says: `The version of ${moment(version.at)} is back`
		});
		await goto(`/d/${id}`);
	}
	/** One file, without asking; one that was deleted in this version as it was before. */
	const one = (f: Shown) =>
		attempt(async () => {
			const p = past!;
			const v = p.version!;
			const seq = f.now ? v.seq : p.before(v.seq);
			const old = await p.state(seq);
			const path = (f.now ?? f.before)!.path;
			if (p.sync.status === 'saved' && !whatChanges(p.sync.doc, old).some((c) => c.id === f.id))
				return void toast(`${path} is the same now`);
			const says = f.now
				? `${path} is back as it was on ${moment(v.at)}`
				: `${path} is back as it was before it was deleted`;
			doLater({ doc: id, seq, old, ids: [f.id], says });
			await goto(`/d/${id}`);
		});

	// ---- the panes ----

	let width = $state(window.innerWidth);
	const narrow = $derived(width < 1000);
	let drawer = $state(false);
	const MIN = 280;
	const left = $derived(narrow ? 0 : 300);
	const right = $derived(
		Math.round(Math.max(MIN, Math.min(prefs.previewWidth * width, width - left - MIN)))
	);
	/** For the browser tests. */
	const expose = (p: Past) => (el: HTMLElement) => void Object.assign(el, { past: p });
</script>

<svelte:head><title>{title ? `History of ${title}` : 'Wolframe'}</title></svelte:head>
<svelte:window
	bind:innerWidth={width}
	onkeydown={(e) => e.key === 'Escape' && !e.defaultPrevented && (drawer = false)}
/>

{#if past}
	{#key past}
		<div data-past {@attach expose(past)} class="flex h-dvh min-h-0 flex-col">
			<header class="flex h-15 shrink-0 items-center gap-1.5 border-b pr-4 pl-3 text-[13px]">
				{#if narrow && !none}
					<Button
						variant="ghost"
						size="icon"
						title="Versions"
						aria-label="Show versions"
						onclick={() => (drawer = !drawer)}
					>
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
				<a
					href="/d/{id}"
					class="flex h-8.5 min-w-0 items-center rounded-lg px-2 text-sm font-medium hover:bg-muted"
				>
					<span class="truncate">{title}</span>
				</a>
				<span class="text-muted-foreground" aria-hidden="true">/</span>
				<h1 class="px-2 text-sm font-medium">History</h1>
				<span class="flex-1"></span>
				{#if version && !none}
					<span class="mr-2 shrink-0 text-muted-foreground">
						{narrow ? time(version.at) : moment(version.at)}
					</span>
					<Button variant="outline" class="text-[13px]" onclick={() => ask(version)}>
						<Undo2 />{narrow ? 'Bring back…' : 'Bring this version back…'}
					</Button>
				{/if}
				<Button class="text-[13px]" href="/d/{id}">
					{narrow ? 'Close' : 'Back to the document'}
				</Button>
				<FeedbackButton />
			</header>
			{#if none}
				<div class="pt-52 text-center">
					<h2 class="mb-1.5 text-[17px] font-semibold">No earlier versions yet</h2>
					<p class="mx-auto max-w-80 text-sm text-muted-foreground">
						{#if past.days}
							Versions without a name are kept for {count(past.days, 'day')}. New ones appear here
							as soon as there is something to compare.
						{:else}
							Everything you write is kept. Versions appear here as soon as there is something to
							compare.
						{/if}
					</p>
				</div>
			{:else if past.versions}
				<div class="relative flex min-h-0 flex-1">
					{#if !narrow}
						<div class="shrink-0" style="width: {left}px"><Versions {past} bringBack={ask} /></div>
					{:else if drawer}
						<button
							class="absolute inset-0 z-10 bg-black/28"
							aria-label="Close versions"
							onclick={() => (drawer = false)}
						></button>
						<div class="absolute inset-y-0 left-0 z-10 w-75 shadow-panel">
							<Versions {past} bringBack={ask} picked={() => (drawer = false)} />
						</div>
					{/if}
					<div class="min-w-0 flex-1"><Changes {past} {narrow} bringBack={one} /></div>
					<Grip
						label="Width of the preview"
						side="right"
						value={right}
						min={MIN}
						max={width - left - MIN}
						change={(px) => remember({ previewWidth: px / width })}
					/>
					<div class="shrink-0" style="width: {right}px">
						<Preview ws={past} past dark={prefs.darkPages && mode.current === 'dark'} />
					</div>
				</div>
			{/if}
		</div>
		<BringBack {past} what={asking} go={all} close={() => (asking = null)} />
	{/key}
{/if}
