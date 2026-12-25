<script lang="ts">
	// The versions of a document by day; the one that is looked at shows its files.
	import Book from '@lucide/svelte/icons/book';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import CircleX from '@lucide/svelte/icons/circle-x';
	import FileText from '@lucide/svelte/icons/file-text';
	import Flag from '@lucide/svelte/icons/flag';
	import Image from '@lucide/svelte/icons/image';
	import Package from '@lucide/svelte/icons/package';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Undo2 from '@lucide/svelte/icons/undo-2';
	import { count } from '#lib/api.ts';
	import type { Past, Shown } from '#lib/past.svelte.ts';
	import { firstName } from '#lib/people.ts';
	import type { Version } from '#lib/server/history.ts';
	import { dayOf, isToday, moment, time } from '#lib/when.ts';
	import Avatar from './app/Avatar.svelte';
	import MoreMenu from './app/MoreMenu.svelte';
	import RenameField from './app/RenameField.svelte';
	import * as Menu from './ui/dropdown-menu/index.ts';

	let {
		past,
		bringBack,
		picked
	}: {
		past: Past;
		bringBack: (v: Version) => void;
		/** A file was chosen. */
		picked?: () => void;
	} = $props();

	let named = $state(false);
	let naming = $state<number | null>(null);
	/** The files that didn't change are shown too. */
	let all = $state(false);

	const days = $derived.by(() => {
		const out: { day: string; versions: Version[] }[] = [];
		for (const v of past.versions ?? []) {
			if (named && !v.name && !v.released.length) continue;
			const day = isToday(v.at) ? 'Today' : dayOf(v.at);
			if (out.at(-1)?.day !== day) out.push({ day, versions: [] });
			out.at(-1)!.versions.push(v);
		}
		return out;
	});
	const who = (v: Version) => v.people.map((p) => firstName(p.display)).join(', ');
	const release = (v: Version) => v.released.map((r) => `${r} released`).join(', ');
	function what(v: Version) {
		if (v.name) return `${time(v.at)} · ${who(v)}${v.released.length ? ` · ${release(v)}` : ''}`;
		if (v.released.length) return `${time(v.at)} · ${who(v)}`;
		if (v.back)
			return v.back.at
				? `Brought back from ${moment(v.back.at)}`
				: 'Brought back an earlier version';
		const [a, b] = v.files;
		if (v.files.length > 2) return `${a.path}, ${v.files.length - 1} more`;
		return b ? `${a.path}, ${b.path}` : (a?.path ?? '');
	}
	const KIND = { new: 'new', deleted: 'deleted', renamed: 'renamed', replaced: 'replaced' };
	const iconOf = (path: string) =>
		/\.(png|jpe?g|gif|webp|svg|pdf)$/i.test(path) ? Image : /\.bib$/i.test(path) ? Book : FileText;
	const changed = $derived(past.files.filter((f) => f.kind !== 'same'));
	const same = $derived(past.files.filter((f) => f.kind === 'same'));
</script>

{#snippet row(f: Shown)}
	{const Icon = $derived(iconOf(f.path))}
	<button
		aria-current={f.id === past.open}
		class="flex h-7 w-full items-center gap-2 rounded-[7px] px-2 text-left aria-[current=true]:bg-background aria-[current=true]:font-medium aria-[current=true]:ring-1 aria-[current=true]:ring-line2"
		onclick={() => {
			past.open = f.id;
			picked?.();
		}}
	>
		<Icon class="size-3.5 shrink-0 text-muted-foreground" />
		<span class="min-w-0 flex-1 truncate">{f.path}</span>
		{#if f.kind in KIND}
			<span class="text-xs font-normal text-muted-foreground">
				{KIND[f.kind as keyof typeof KIND]}
			</span>
		{/if}
	</button>
{/snippet}

<nav aria-label="Versions" class="flex h-full flex-col border-r bg-panel text-[13px]">
	<div class="flex h-9 shrink-0 items-center gap-1.5 border-b pr-2 pl-4 text-xs font-semibold">
		<span class="flex-1">History</span>
		<button
			aria-pressed={named}
			class="flex h-6.5 items-center gap-1.5 rounded-[7px] px-2 font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-muted aria-pressed:text-foreground"
			onclick={() => (named = !named)}
		>
			<Flag class="size-3.5" />Named only
		</button>
	</div>
	<div class="min-h-0 flex-1 overflow-auto px-2 pt-1 pb-3">
		{#each days as { day, versions } (day)}
			<h3 class="mx-2 mt-3.5 mb-1 text-xs font-semibold text-muted-foreground">{day}</h3>
			{#each versions as v (v.seq)}
				{const on = $derived(v.seq === past.wanted)}
				<div data-version={v.seq} class={['group relative rounded-[9px]', on && 'bg-muted']}>
					{#if naming === v.seq}
						<div class="p-2">
							<RenameField
								value={v.name ?? ''}
								label="Name of this version"
								class="h-7.5 w-full rounded-[7px] bg-background px-2.25 ring-[1.5px] ring-ring outline-none"
								done={(name) => {
									naming = null;
									if (name) void past.name(v.seq, name);
								}}
							/>
							<small class="mt-1.25 ml-0.5 block text-xs text-muted-foreground">
								{time(v.at)} · {who(v)}
							</small>
						</div>
					{:else}
						<button
							aria-current={on}
							class="block w-full rounded-[9px] px-2.5 py-2 text-left hover:bg-muted"
							onclick={() => ((all = false), void past.look(v.seq))}
						>
							<span class="flex min-h-5.5 items-center gap-2">
								{#if v.name}
									<Flag class="size-3.5 shrink-0 text-muted-foreground" />
									<b class="min-w-0 flex-1 truncate font-semibold">{v.name}</b>
								{:else if v.released.length}
									<Package class="size-3.5 shrink-0 text-muted-foreground" />
									<b class="min-w-0 flex-1 truncate font-semibold">{release(v)}</b>
								{:else}
									<time datetime={v.at} class="tabular-nums">{time(v.at)}</time>
									<span class="min-w-0 flex-1 truncate">{who(v)}</span>
								{/if}
								<span
									class="flex -space-x-1 group-focus-within:invisible group-hover:invisible pointer-coarse:invisible"
								>
									{#each v.people.slice(0, 3) as p (p.user)}
										<Avatar name={p.display} small />
									{/each}
								</span>
							</span>
							<small class="flex items-center gap-1.25 text-xs text-muted-foreground">
								{#if v.back && !v.name && !v.released.length}
									<Undo2 class="size-3.5 shrink-0" />
								{/if}
								<span class="truncate">{what(v)}</span>
							</small>
						</button>
						<MoreMenu
							title="More"
							label="More for {v.name ?? moment(v.at)}"
							class="absolute top-1.5 right-1.5 h-6.5 min-w-6.5 rounded-md px-1 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100"
						>
							{#if v.name}
								<Menu.Item onSelect={() => (naming = v.seq)}><Pencil />Rename</Menu.Item>
								<Menu.Item onSelect={() => past.name(v.seq, null)}>
									<CircleX />Remove the name
								</Menu.Item>
							{:else}
								<Menu.Item onSelect={() => (naming = v.seq)}><Flag />Name this version…</Menu.Item>
							{/if}
							<Menu.Item onSelect={() => bringBack(v)}><Undo2 />Bring this version back…</Menu.Item>
						</MoreMenu>
						{#if v.seq === past.seq && on && past.files.length}
							<div class="px-1.5 pb-1.5">
								{#each changed as f (f.id)}{@render row(f)}{/each}
								{#if same.length}
									{#if changed.length}<hr class="mx-2 my-1.25 border-line2" />{/if}
									<button
										aria-expanded={all}
										class="flex h-7 w-full items-center gap-2 rounded-[7px] px-2 text-muted-foreground"
										onclick={() => (all = !all)}
									>
										<ChevronDown class={['size-3.5', all && 'rotate-180']} />
										{count(same.length, 'unchanged file')}
									</button>
									{#if all}{#each same as f (f.id)}{@render row(f)}{/each}{/if}
								{/if}
							</div>
						{/if}
					{/if}
				</div>
			{/each}
		{:else}
			<p class="px-2 py-4 text-muted-foreground">No version has a name yet</p>
		{/each}
		{#if past.days}
			<p class="mx-2 mt-4 text-xs text-muted-foreground">
				Versions without a name are kept for {count(past.days, 'day')}.
			</p>
		{/if}
	</div>
</nav>
