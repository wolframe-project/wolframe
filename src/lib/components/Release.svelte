<script lang="ts">
	// Releasing a package: what goes out, what is in the way, and what was released before.
	import { untrack, type Component } from 'svelte';
	import CircleX from '@lucide/svelte/icons/circle-x';
	import Download from '@lucide/svelte/icons/download';
	import Lock from '@lucide/svelte/icons/lock';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import { api, attempt, count } from '#lib/api.ts';
	import { nextVersions, setVersion } from '#lib/package.ts';
	import { allow, same } from '#lib/reach.ts';
	import type { Effect, Reach, Status } from '#lib/server/own.ts';
	import { when } from '#lib/when.ts';
	import type { Workspace } from '#lib/workspace.svelte.ts';
	import ImportLine from './app/ImportLine.svelte';
	import Note from './app/Note.svelte';
	import Sheet from './app/Sheet.svelte';
	import ReachPicker from './ReachPicker.svelte';
	import { Button } from './ui/button/index.ts';

	let { ws, open = $bindable() }: { ws: Workspace; open: boolean } = $props();

	const p = $derived(ws.pack);
	const full = $derived(`${p?.ns}/${p?.name}`);
	/** All of them go out. */
	const paths = $derived(ws.files.map((f) => f.path).sort());
	const owner = $derived(ws.sync.role === 'owner');
	const released = $derived(!!p?.releases.some((r) => r.version === p.version));
	/** Released, and changed since: it needs another number. */
	const raise = $derived(owner && released && !!p?.changed && !p.taken);
	const sending = $derived(ws.sync.unsent || !!p?.waiting.length);
	const errors = $derived(ws.compiler?.problems.filter((x) => x.severity === 'error').length ?? 0);
	const next = $derived(nextVersions(p?.releases[0]?.version ?? '0.0.0'));
	const KINDS = [
		'Something is fixed',
		'Something is new, documents keep working',
		'Documents have to be changed'
	];
	let kind = $state(0);
	let busy = $state(false);
	const now = $derived<Reach>(p?.reach ?? { who: 'own', teams: [] });
	let reach = $state.raw<Reach>({ who: 'own', teams: [] });
	let means = $state.raw<Effect | null>(null);
	$effect(() => {
		if (!open) return;
		untrack(() => {
			kind = 0;
			reach = now;
		});
	});
	const other = $derived(!same(reach, now));
	/** Chosen teams, but none is chosen; or it isn't known yet what the choice means. */
	const nowhere = $derived((reach.who === 'teams' && !reach.teams.length) || !means);
	const whose = $derived(ws.info?.team ? `admins of ${ws.info.ownerName}` : ws.info?.ownerName);

	const anyway = $derived(errors || means?.needs.length ? ' anyway' : '');

	const inTheWay = $derived.by(() => {
		if (p?.fault) return p.fault;
		if (!p?.taken) return null;
		const whose = p.taken.title
			? `belongs to the document “${p.taken.title}”`
			: 'is taken by another document';
		return `The name “${p.name}” ${whose}. Choose another one in typst.toml.`;
	});
	const title = $derived.by(() => {
		if (!p?.name) return 'Release';
		if (owner && raise) return `Release ${p.name}`;
		if (owner && !released) return `Release ${p.name} ${p.version}`;
		return released && !p.changed ? `${p.name} ${p.version} is released` : `${p.name} ${p.version}`;
	});
	const close = () => (open = false);
	function openToml() {
		ws.open = ws.files.find((f) => f.path === 'typst.toml')?.id ?? ws.open;
		close();
	}
	const sent = async () => {
		for (let i = 0; ws.sync.unsent && i < 100; i++) await new Promise((r) => setTimeout(r, 100));
		if (ws.sync.unsent) throw new Error('Not everything has been sent yet');
	};
	const run = (fn: () => Promise<unknown>) =>
		attempt(async () => {
			busy = true;
			try {
				await fn();
			} finally {
				busy = false;
				// (also after a refusal: it says what is different now)
				await ws.loadPack().catch(() => {});
			}
		});
	const release = (version: string) =>
		run(async () => {
			await sent();
			ws.pack = await api<Status>('POST', `/api/doc/${ws.sync.id}/release`, { version, reach });
		});
	const setReach = () =>
		run(async () => {
			ws.pack = await api<Status>('PATCH', `/api/doc/${ws.sync.id}/package`, { reach });
		});
	function number() {
		setVersion(ws.files, full, next[kind], (text, id) => ws.undoOf(text, id));
	}
</script>

{#snippet note(Icon: Component<{ class?: string }>, text: string, bad = false, more = '')}
	<Note icon={Icon} {bad}>
		{text}
		{#if more}<span class="block max-h-24 overflow-auto text-muted-foreground">{more}</span>{/if}
	</Note>
{/snippet}
{#snippet where()}
	<ReachPicker doc={ws.sync.id} name={p!.name!} ofTeam={p!.team} bind:value={reach} bind:means />
{/snippet}
{#snippet earlier()}
	{#if p?.releases.length}
		<div class="mt-4.5">
			<h3 class="mb-1 text-xs font-semibold text-muted-foreground">Released</h3>
			<div class="max-h-45 overflow-auto">
				{#each p.releases as r (r.name + r.version)}
					<div class="flex h-9 items-center gap-3 border-t">
						<b class="min-w-13 font-medium tabular-nums">{r.version}</b>
						<span class="flex-1 text-muted-foreground">{when(r.at)}</span>
						<ImportLine name={r.name} version={r.version} short />
						<a
							href="/packages/{r.name}-{r.version}.zip"
							download
							title="Download for the Typst CLI"
							aria-label="Download {r.version}"
							class="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
						>
							<Download class="size-3.75" />
						</a>
					</div>
				{/each}
			</div>
		</div>
	{/if}
{/snippet}
{#snippet about(text: string)}<p class="mt-1.5 text-muted-foreground">{text}</p>{/snippet}
{#snippet notes()}
	{@render note(
		TriangleAlert,
		`All ${paths.length} files of this document go out, drafts too.`,
		false,
		paths.join(', ')
	)}
	{#if errors}{@render note(TriangleAlert, `The document has ${count(errors, 'error')}.`)}{/if}
	{#if sending}{@render note(RefreshCw, 'Your last changes are still being sent.')}{/if}
{/snippet}

{#if p}
	<Sheet {open} {title} {close}>
		{#if released && !p.changed}
			{@render about('Nothing has changed since then.')}
			{#if owner && p.reach}
				{@render where()}
				{#if !other}
					{@render note(
						Lock,
						'Documents that use a version already keep it, also when you allow less.'
					)}
				{/if}
			{/if}
			<ImportLine name={full} version={p.version!} />
			{@render earlier()}
		{:else if !owner}
			{@render about(
				released
					? `${p.version} is released and stays as it is. Only ${whose} can release the changes since then.`
					: `Only ${whose} can release it. Until then, only people who can open this document can import it.`
			)}
			{#if inTheWay}{@render note(CircleX, inTheWay, true)}
			{:else}<ImportLine name={full} version={p.version!} />{/if}
			{@render earlier()}
		{:else if raise}
			{@render about(
				`${p.version} is released and stays as it is. Your changes since then need a new number.`
			)}
			<div role="radiogroup" aria-label="New version" class="mt-3.5 grid gap-1">
				{#each next as v, i (v)}
					<label
						class="flex h-9.5 items-center gap-2.5 rounded-[9px] px-3 has-checked:bg-muted has-focus-visible:ring-2 has-focus-visible:ring-ring"
					>
						<input type="radio" name="version" value={i} bind:group={kind} class="peer sr-only" />
						<i
							class="size-3.75 rounded-full border-[1.5px] border-ring peer-checked:border-[4.5px] peer-checked:border-foreground"
						></i>
						<b class="min-w-13 font-medium tabular-nums">{v}</b>
						<span class="text-muted-foreground">{KINDS[i]}</span>
					</label>
				{/each}
			</div>
			{@render where()}
			{@render notes()}
			{@render earlier()}
		{:else}
			{@render about('From then on this version never changes.')}
			{#if inTheWay}{@render note(CircleX, inTheWay, true)}
			{:else}
				{@render where()}
				{@render notes()}
				<ImportLine name={full} version={p.version!} />
			{/if}
		{/if}
		{#snippet buttons()}
			{#if owner && released && !p.changed && other}
				<Button variant="ghost" class="text-muted-foreground" onclick={close}>Cancel</Button>
				<Button disabled={busy || nowhere} onclick={setReach}>{allow(reach.who, p.team)}</Button>
			{:else if !owner || (released && !p.changed)}
				<Button onclick={close}>Done</Button>
			{:else}
				<Button variant="ghost" class="text-muted-foreground" onclick={close}>Cancel</Button>
				{#if raise}
					<Button
						variant="outline"
						disabled={busy}
						onclick={() =>
							attempt(async () => {
								number();
								close();
							})}
					>
						Only change the number
					</Button>
					<Button
						disabled={busy || sending || nowhere}
						onclick={() => {
							const version = next[kind];
							void attempt(async () => {
								number();
								await release(version);
							});
						}}
					>
						Release {next[kind]}{anyway}
					</Button>
				{:else if inTheWay}
					<Button variant="outline" onclick={openToml}>Open typst.toml</Button>
					<Button disabled>Release{p.fault ? '' : ` ${p.version}`}</Button>
				{:else}
					<Button disabled={busy || sending || nowhere} onclick={() => release(p.version!)}>
						Release {p.version}{anyway}
					</Button>
				{/if}
			{/if}
		{/snippet}
	</Sheet>
{/if}
