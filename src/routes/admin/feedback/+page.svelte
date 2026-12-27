<script lang="ts">
	// What people have sent with the feedback button, for the group `ADMIN_GROUP`: to read and to tick
	// off. Everything in it was written by others: only ever shown as text.
	import Check from '@lucide/svelte/icons/check';
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import Copy from '@lucide/svelte/icons/copy';
	import Download from '@lucide/svelte/icons/download';
	import FileText from '@lucide/svelte/icons/file-text';
	import Lightbulb from '@lucide/svelte/icons/lightbulb';
	import MessageSquare from '@lucide/svelte/icons/message-square';
	import Search from '@lucide/svelte/icons/search';
	import Trash from '@lucide/svelte/icons/trash-2';
	import Undo2 from '@lucide/svelte/icons/undo-2';
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { api, attempt, Failed } from '#lib/api.ts';
	import { confirmAction } from '#lib/choice.svelte.ts';
	import AccountMenu from '#lib/components/AccountMenu.svelte';
	import Avatar from '#lib/components/app/Avatar.svelte';
	import MoreMenu from '#lib/components/app/MoreMenu.svelte';
	import FeedbackButton from '#lib/components/FeedbackButton.svelte';
	import Kinds from '#lib/components/Kinds.svelte';
	import SentAlong from '#lib/components/SentAlong.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { hereIs, lookForNews, news } from '#lib/feedback.svelte.ts';
	import { asText, type Received, type Whole } from '#lib/report.ts';
	import { isToday, moment, shortDay, time, when } from '#lib/when.ts';

	const ICONS = { Problem: CircleAlert, Idea: Lightbulb, Other: MessageSquare };
	const TABS = ['Open', 'Done'] as const;

	let all = $state.raw<Received[] | null>(null);
	let tab = $state<(typeof TABS)[number]>('Open');
	let query = $state('');
	let chosen = $state('');
	/** The chosen one, once it is here. */
	let one = $state.raw<Whole | null>(null);

	const of = (t: string) => all?.filter((r) => !!r.done === (t === 'Done')) ?? [];
	const words = $derived(query.toLowerCase().split(/\s+/).filter(Boolean));
	const found = $derived(
		of(tab).filter((r) => {
			const text = `${r.text} ${r.display} ${r.user} ${r.title ?? ''}`.toLowerCase();
			return words.every((w) => text.includes(w));
		})
	);

	$effect(() => hereIs({ place: () => ({ page: 'Feedback' }) }));
	$effect(() => {
		void attempt(async () => {
			try {
				all = await api<Received[]>('GET', '/api/admin/feedback');
				await look(found[0]?.id);
			} catch (e) {
				if (!(e instanceof Failed) || e.status !== 404) throw e;
				toast("This page doesn't exist");
				await goto('/', { replaceState: true });
			}
		});
	});

	const url = (id: string) => `/api/admin/feedback/${id}`;
	function put(r: Whole) {
		all = all!.map((x) => (x.id === r.id ? r : x));
		if (chosen === r.id) one = r;
	}
	/** Shows it; from then on it isn't new any more. */
	async function look(id: string | undefined) {
		chosen = id ?? '';
		if (one?.id !== chosen) one = null;
		if (!id) return;
		const r = await api<Whole>('PATCH', url(id), { seen: true });
		put(r);
		await lookForNews(true);
	}
	function show(t: typeof tab) {
		tab = t;
		void attempt(() => look(found[0]?.id));
	}
	/** The one that takes the place of this one in the list. */
	const next = (id: string) => {
		const at = found.findIndex((r) => r.id === id);
		return (found[at + 1] ?? found[at - 1])?.id;
	};
	const tick = (r: Whole) =>
		attempt(async () => {
			const after = next(r.id);
			put(await api<Whole>('PATCH', url(r.id), { done: !r.done }));
			await look(after);
		});
	async function remove(r: Whole) {
		const what =
			'With its picture and copy. Only the backups of the last 14 nights still have it. The sender is not told.';
		if (!(await confirmAction('Delete this message?', what))) return;
		await attempt(async () => {
			const after = next(r.id);
			await api('DELETE', url(r.id));
			all = all!.filter((x) => x.id !== r.id);
			await look(after);
		});
	}
	const copy = (r: Whole) =>
		attempt(async () => {
			await navigator.clipboard.writeText(asText(r));
			toast('Copied, with everything that was sent along');
		});
	const at = (iso: string) => (isToday(iso) ? `Today, ${time(iso)}` : moment(iso));
	/** 30 days after it was done, see `expire()`. */
	const gone = (done: string) => new Date(Date.parse(done) + 30 * 86_400_000).toISOString();
	const both = (r: Whole) =>
		r.picture && r.copy
			? 'The picture and the copy are'
			: r.copy
				? 'The copy is'
				: 'The picture is';
</script>

<svelte:head><title>Feedback</title></svelte:head>

{#snippet kind(k: Received['kind'])}
	{const Icon = $derived(ICONS[k])}
	<span class="inline-flex shrink-0 items-center gap-1.25"><Icon class="size-3.25" />{k}</span>
{/snippet}

<div class="flex h-dvh flex-col">
	<header class="flex h-15 shrink-0 items-center gap-1.5 border-b pr-4 pl-3 text-[13px]">
		<a
			href="/"
			title="All documents"
			class="flex h-10 shrink-0 items-center gap-2.5 rounded-[10px] pr-2.5 pl-1.5 text-sm font-semibold hover:bg-muted"
		>
			<span class="grid size-7 place-items-center rounded-lg bg-muted">
				<FileText class="size-4" />
			</span>Documents
		</a>
		<span class="text-muted-foreground" aria-hidden="true">/</span>
		<h1 class="px-2 text-sm font-medium">Feedback</h1>
		<span class="flex-1"></span>
		<FeedbackButton />
		<MoreMenu dot={news.fresh > 0}><AccountMenu /></MoreMenu>
	</header>
	{#if all}
		<div class="flex min-h-0 flex-1 text-[13px]">
			<nav aria-label="Feedback" class="flex w-100 shrink-0 flex-col border-r bg-panel max-lg:w-75">
				<div class="grid gap-2.5 border-b p-3">
					<Kinds label="Which" all={TABS} value={tab} choose={show} wide>
						{#snippet more(t)}
							{const n = $derived(of(t).length)}
							{#if n}<span class="text-muted-foreground tabular-nums">{n}</span>{/if}
						{/snippet}
					</Kinds>
					<label class="flex h-8.5 items-center gap-2.5 rounded-lg bg-muted px-3.25">
						<Search class="size-3.75 text-muted-foreground" />
						<input
							type="search"
							aria-label="Search text and people"
							placeholder="Search text and people"
							class="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
							bind:value={query}
						/>
					</label>
				</div>
				<div class="min-h-0 flex-1 overflow-auto p-1.5">
					{#each found as r (r.id)}
						<button
							data-report={r.id}
							aria-current={r.id === chosen}
							class="grid w-full grid-cols-[8px_minmax(0,1fr)] gap-x-2.5 rounded-[9px] px-2.5 py-2.25 text-left leading-[1.45] outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current=true]:bg-muted"
							onclick={() => attempt(() => look(r.id))}
						>
							<span class={['mt-1.5 size-2 rounded-full', !r.seen && !r.done && 'bg-destructive']}>
								{#if !r.seen && !r.done}<span class="sr-only">New</span>{/if}
							</span>
							<span class="min-w-0">
								<span
									class={[
										'line-clamp-2 wrap-anywhere',
										r.seen || r.done ? 'font-medium' : 'font-semibold'
									]}
								>
									{r.text}
								</span>
								<small class="mt-0.5 flex gap-1.5 text-xs text-muted-foreground">
									{@render kind(r.kind)}
									<span class="truncate">· {r.display} · {r.title ?? r.page}</span>
									<span class="ml-auto shrink-0">{when(r.at)}</span>
								</small>
							</span>
						</button>
					{:else}
						{#if query}
							<p class="px-2.5 py-2 text-muted-foreground">Nothing found</p>
						{/if}
					{/each}
				</div>
			</nav>
			{#if one}
				<main
					aria-label="{one.kind} from {one.display}"
					class="min-w-0 flex-1 overflow-auto px-8 py-6.5 leading-[1.55]"
				>
					{#key one.id}
						<div class="max-w-190">
							<div class="flex items-center gap-2 text-muted-foreground">
								<Avatar name={one.display} color={0} />
								<b class="truncate font-semibold text-foreground">{one.display}</b>
								<span class="truncate">{one.user}</span>
								<span>·</span>{@render kind(one.kind)}
								<span>·</span><span class="shrink-0">{at(one.at)}</span>
							</div>
							{#if one.done}
								<p class="mt-2 text-muted-foreground">
									Done on {moment(one.done)}{one.doneBy ? ` by ${one.doneBy}` : ''}.
									{#if one.picture || one.copy}
										{both(one)} deleted on {shortDay(gone(one.done))}.
									{/if}
								</p>
							{/if}
							<p class="mt-3.5 mb-4.5 text-[15px] wrap-anywhere whitespace-pre-wrap">{one.text}</p>
							<div class="mb-5 flex flex-wrap gap-2">
								<Button
									variant={one.done ? 'outline' : 'default'}
									class="text-[13px]"
									onclick={() => tick(one!)}
								>
									{#if one.done}<Undo2 />Open again{:else}<Check />Done{/if}
								</Button>
								{#if one.copy}
									<Button
										variant="outline"
										class="text-[13px]"
										onclick={() => location.assign(`${url(one!.id)}/copy`)}
									>
										<Download />Download the copy
									</Button>
								{/if}
								<Button variant="outline" class="text-[13px]" onclick={() => copy(one!)}>
									<Copy />Copy as text
								</Button>
								<Button
									variant="ghost"
									class="text-[13px] text-muted-foreground"
									onclick={() => remove(one!)}
								>
									<Trash />Delete…
								</Button>
							</div>
							{#if one.picture}
								<a
									href="{url(one.id)}/picture"
									target="_blank"
									rel="noopener"
									title="Open the picture"
									class="mb-4.5 block w-max max-w-full overflow-hidden rounded-[9px] bg-(--ground) ring-1 ring-line2"
								>
									<img
										src="{url(one.id)}/picture"
										alt="Sent along by {one.display}"
										class="max-h-80 max-w-full"
									/>
								</a>
							{/if}
							<SentAlong context={one.context} />
						</div>
					{/key}
				</main>
			{:else if !of(tab).length}
				<main class="grid flex-1 place-content-center text-center">
					<h2 class="mb-1.5 text-[17px] font-semibold">
						{tab === 'Open' ? 'Nothing open' : 'Nothing done yet'}
					</h2>
					<p class="text-sm text-muted-foreground">
						{tab === 'Open'
							? 'What people send with the feedback button appears here.'
							: 'What you tick off appears here.'}
					</p>
				</main>
			{/if}
		</div>
	{/if}
</div>
