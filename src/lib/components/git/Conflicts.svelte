<script lang="ts">
	// The places where both sides have changed the same thing: one after the other, side by side.
	import { presentableDiff } from '@codemirror/merge';
	import Check from '@lucide/svelte/icons/check';
	import Trash from '@lucide/svelte/icons/trash-2';
	import UserRound from '@lucide/svelte/icons/user-round';
	import { sizeText } from '#lib/count.ts';
	import Bytes, { typeOf } from '#lib/components/app/Bytes.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import type { Git } from '#lib/git.svelte.ts';
	import type { Choice, GitPlace, GitPull } from '#lib/git.ts';
	import { numbered } from '#lib/project.ts';
	import { nameOf } from '#lib/tree.ts';
	import { noted } from '#lib/trail.ts';
	import { when } from '#lib/when.ts';
	import Say from './Say.svelte';

	let { git, p }: { git: Git; p: GitPull } = $props();

	const places = $derived(p.places);
	const at = $derived(
		places.find((x) => x.key === git.place) ?? places.find((x) => !git.choices[x.key]) ?? places[0]
	);
	const several = $derived(new Set(places.map((x) => x.doc)).size > 1);
	const now = $derived(git.choices[at.key]);
	const picture = (x: GitPlace) => !!typeOf(x.path)?.startsWith('image/');

	const label = (x: GitPlace) =>
		x.kind === 'text'
			? `Line ${x.line}`
			: x.kind === 'deleted'
				? x.by === 'theirs'
					? 'Deleted in Git'
					: 'Deleted here'
				: picture(x)
					? 'Two pictures'
					: 'Two files';
	const about = (x: GitPlace) =>
		x.kind === 'text'
			? `line ${x.line}`
			: x.kind === 'deleted'
				? x.by === 'theirs'
					? 'changed here, deleted in Git'
					: 'deleted here, changed in Git'
				: `another ${picture(x) ? 'picture' : 'file'} on each side`;

	type Piece = { text: string; on?: boolean };
	/** What of `text` isn't in `other`. */
	function marked(text: string, other: string): Piece[] {
		const out: Piece[] = [];
		let from = 0;
		for (const c of presentableDiff(other, text, { scanLimit: 500, timeout: 200 })) {
			out.push({ text: text.slice(from, c.fromB) }, { text: text.slice(c.fromB, c.toB), on: true });
			from = c.toB;
		}
		return [...out, { text: text.slice(from) }].filter((x) => x.text);
	}
	type Side = {
		by: 'ours' | 'theirs';
		sub: string;
		before?: string;
		after?: string;
		pieces?: Piece[];
		/** A picture or another file: where its bytes are. */
		bytes?: string;
	};
	const sides = $derived.by((): Side[] => {
		const theirs = [at.who, at.at && when(at.at)].filter(Boolean).join(', ');
		const here = 'what is in the document now';
		const blob = (h: string) => `/api/doc/${at.doc}/blob/${h}`;
		const far = (h: string) => git.url('file', { doc: at.doc, blob: h });
		if (at.kind === 'text') {
			const { before, after } = at;
			return [
				{ by: 'ours', sub: here, before, after, pieces: marked(at.ours, at.theirs) },
				{ by: 'theirs', sub: theirs, before, after, pieces: marked(at.theirs, at.ours) }
			];
		}
		if (at.kind === 'file')
			return [
				{
					by: 'ours',
					sub: at.oursSize ? sizeText(at.oursSize) : here,
					bytes: at.ours ? blob(at.ours) : undefined
				},
				{
					by: 'theirs',
					sub: [theirs, sizeText(at.theirsSize)].filter(Boolean).join(', '),
					bytes: far(at.theirs)
				}
			];
		const pieces = at.text === null ? undefined : marked(at.text, at.was ?? '');
		const bytes = at.blob ? (at.by === 'theirs' ? blob : far)(at.blob) : undefined;
		return [
			{ by: 'ours', sub: here, ...(at.by === 'theirs' && { pieces, bytes }) },
			{ by: 'theirs', sub: theirs, ...(at.by === 'ours' && { pieces, bytes }) }
		];
	});
	async function load(url: string) {
		const r = noted(await fetch(url, { redirect: 'manual' }).catch(() => null), url);
		return r?.ok ? new Uint8Array(await r.arrayBuffer()) : null;
	}
	const take = (c: Choice) => {
		git.place = at.key; // (it stays in view)
		git.choose(at, c);
	};
	const decided = $derived(places.length - git.undecided);
</script>

{#snippet taken(on: boolean, label: string, c: Choice)}
	<Button
		variant={on ? 'default' : 'outline'}
		class="h-8 text-[13px]"
		aria-pressed={on}
		disabled={!!git.busy}
		onclick={() => take(c)}
	>
		{#if on}<Check />Taken{:else}{label}{/if}
	</Button>
{/snippet}

<header class="shrink-0 border-b px-5 pt-4.5 pb-3.5">
	<Dialog.Title class="mb-0.75 text-base leading-6 font-semibold">
		Both sides have changed the same thing
	</Dialog.Title>
	<p class="text-muted-foreground">
		Everything else is merged already. Nothing changes until you press “Pull”.
	</p>
</header>
<div
	class="grid min-h-0 flex-1 grid-cols-[250px_minmax(0,1fr)] max-[760px]:grid-cols-1 max-[760px]:grid-rows-[auto_minmax(0,1fr)]"
>
	<nav
		aria-label="Places"
		class="min-w-0 overflow-auto border-r bg-panel px-2 py-2.5 max-[760px]:flex max-[760px]:gap-1 max-[760px]:border-r-0 max-[760px]:border-b max-[760px]:p-2"
	>
		{#each places as x (x.key)}
			{const done = $derived(!!git.choices[x.key])}
			<button
				aria-current={x === at ? 'true' : undefined}
				class="flex min-h-12 w-full items-center gap-2.25 rounded-lg px-2.5 py-1.5 text-left outline-hidden hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-[current]:bg-muted max-[760px]:min-h-9.5 max-[760px]:w-auto max-[760px]:flex-1"
				onclick={() => (git.place = x.key)}
			>
				<span
					class={[
						'grid size-4.5 shrink-0 place-items-center rounded-full border-[1.5px]',
						done ? 'border-foreground bg-foreground text-background' : 'border-input'
					]}
				>
					{#if done}<Check class="size-2.75" strokeWidth={3} />{/if}
				</span>
				<span class="min-w-0 flex-1">
					<b class="block truncate font-medium" title={x.path}>{x.path}</b>
					<small class="block truncate text-[12.5px] text-muted-foreground max-[760px]:hidden">
						{several ? `${x.title} · ` : ''}{label(x)}
					</small>
				</span>
				<span class="sr-only">{done ? 'decided' : 'not decided'}</span>
			</button>
		{/each}
	</nav>
	<div class="flex min-h-0 min-w-0 flex-col overflow-hidden px-5 pt-4 pb-4.5">
		<h3 class="mb-3 truncate text-sm font-semibold">
			{at.path}<span class="ml-2 text-[13px] font-normal text-muted-foreground">{about(at)}</span>
		</h3>
		{#if git.fresh.has(at.key) && !now}
			<Say icon={UserRound} class="mb-3.5">
				Somebody has just changed this here. Please look at it once more.
			</Say>
		{/if}
		<div
			class="grid min-h-0 flex-1 grid-cols-2 gap-3.5 max-[760px]:grid-cols-1 max-[760px]:grid-rows-2"
		>
			{#each sides as s (s.by)}
				{const on = $derived(now === s.by)}
				<section
					aria-label={s.by === 'ours' ? 'Wolframe' : 'Git'}
					class={[
						'flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-background',
						on ? 'border-foreground ring-1 ring-foreground' : 'border-input'
					]}
				>
					<div class="flex shrink-0 items-center gap-2 border-b py-2.5 pr-2.5 pl-3.5">
						<span class="min-w-0 flex-1">
							<b class="block font-semibold">{s.by === 'ours' ? 'Wolframe' : 'Git'}</b>
							<small class="block truncate text-[12.5px] text-muted-foreground">{s.sub}</small>
						</span>
						{@render taken(on, 'Take this', s.by)}
					</div>
					{#if s.pieces}
						<!-- svelte-ignore a11y_no_noninteractive_tabindex (it can be scrolled) -->
						<pre
							tabindex="0"
							class="min-h-0 flex-1 overflow-auto px-3.5 py-3 font-mono text-[12.5px] leading-[1.65] wrap-anywhere whitespace-pre-wrap outline-hidden"><span
								class="text-muted-foreground">{s.before ?? ''}</span
							>{#each s.pieces as x, i (i)}{#if x.on}<mark
										class="rounded-[3px] bg-(--person-0)/24 text-inherit">{x.text}</mark
									>{:else}{x.text}{/if}{/each}<span class="text-muted-foreground"
								>{s.after ?? ''}</span
							></pre>
					{:else if s.bytes}
						<div class="min-h-0 flex-1 bg-(--ground) p-4.5">
							<Bytes path={at.path} hash={s.bytes} {load} />
						</div>
					{:else}
						<div
							class="grid flex-1 place-content-center justify-items-center gap-2 p-5 text-center text-muted-foreground"
						>
							{#if at.kind === 'deleted'}<Trash class="size-5.5" />The file is deleted
							{:else}It is a text here{/if}
						</div>
					{/if}
				</section>
			{/each}
		</div>
		{#if at.kind !== 'deleted'}
			<div class="mt-3.5 flex items-center gap-2.5 text-muted-foreground">
				{#if at.kind === 'text'}
					{@render taken(now === 'both', 'Take both, one after the other', 'both')}
					<span>You can tidy it up afterwards in the document.</span>
				{:else}
					{@render taken(now === 'both', 'Keep both', 'both')}
					<span>
						Git’s becomes <code class="font-mono text-xs">{nameOf(numbered(at.path, 2))}</code>.
					</span>
				{/if}
			</div>
		{/if}
	</div>
</div>
<footer class="flex shrink-0 items-center gap-2 border-t px-5 py-3.5">
	<span class="min-w-0 flex-1 text-muted-foreground" role="status">
		{#if git.trouble}<span class="text-destructive">{git.trouble.message}</span>
		{:else}{decided} of {places.length} decided{/if}
	</span>
	<Button variant="ghost" class="text-[13px] text-muted-foreground" onclick={git.close}>
		Cancel
	</Button>
	<Button class="text-[13px]" disabled={git.undecided > 0 || !!git.busy} onclick={git.go}>
		{git.busy ? 'Pulling…' : 'Pull'}
	</Button>
</footer>
