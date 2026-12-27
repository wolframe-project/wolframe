<script lang="ts">
	// All documents of everybody, for the group `ADMIN_GROUP`: to download what somebody left behind.
	import Download from '@lucide/svelte/icons/download';
	import FileText from '@lucide/svelte/icons/file-text';
	import Search from '@lucide/svelte/icons/search';
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { api, attempt, Failed } from '#lib/api.ts';
	import AccountMenu from '#lib/components/AccountMenu.svelte';
	import MoreMenu from '#lib/components/app/MoreMenu.svelte';
	import FeedbackButton from '#lib/components/FeedbackButton.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { hereIs, news } from '#lib/feedback.svelte.ts';
	import type { Archived } from '#lib/server/admin.ts';
	import { shortDay, when } from '#lib/when.ts';

	let docs = $state.raw<Archived[] | null>(null);
	let query = $state('');
	$effect(() => {
		void attempt(async () => {
			try {
				docs = await api<Archived[]>('GET', '/api/admin/doc');
			} catch (e) {
				if (!(e instanceof Failed) || e.status !== 404) throw e;
				toast("This page doesn't exist");
				await goto('/', { replaceState: true });
			}
		});
	});
	$effect(() => hereIs({ place: () => ({ page: 'All documents of everyone' }) }));
	const words = $derived(query.toLowerCase().split(/\s+/).filter(Boolean));
	const found = $derived(
		docs?.filter((d) => {
			const text = `${d.title} ${d.ownerName} ${d.team ? '' : d.owner}`.toLowerCase();
			return words.every((w) => text.includes(w));
		}) ?? []
	);
	const until = (deleted: string) => {
		const d = new Date(deleted);
		d.setDate(d.getDate() + 30);
		return shortDay(d.toISOString());
	};
</script>

<svelte:head><title>All documents of everyone</title></svelte:head>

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
		<span class="truncate px-2 text-sm font-medium">All documents of everyone</span>
		<span class="flex-1"></span>
		<FeedbackButton />
		<MoreMenu dot={news.fresh > 0}><AccountMenu /></MoreMenu>
	</header>
	{#if docs}
		<main class="min-h-0 flex-1 overflow-auto px-6 py-8 text-[13px]">
			<div class="mx-auto max-w-280">
				<h1 class="mb-1 text-[17px] font-semibold">All documents of everyone</h1>
				<p class="mb-4.5 text-muted-foreground">
					For when somebody has left. You can download the files as they are now, but not open or
					change a document. Every download is noted in the server's log.
				</p>
				<label class="flex h-10 items-center gap-2.5 rounded-[10px] bg-muted px-3.5">
					<Search class="size-4 text-muted-foreground" />
					<input
						type="search"
						aria-label="Search titles and owners"
						placeholder="Search titles and owners"
						class="min-w-0 flex-1 bg-transparent outline-none"
						bind:value={query}
					/>
				</label>
				<table class="mt-2.5 w-full table-fixed">
					<thead class="text-left text-xs text-muted-foreground">
						<tr class="h-8.5 border-b">
							<th class="font-semibold">Title</th>
							<th class="w-[25%] font-semibold">Owner</th>
							<th class="w-[16%] font-semibold">Last edited</th>
							<th class="w-44"><span class="sr-only">Archive</span></th>
						</tr>
					</thead>
					<tbody>
						{#each found as d (d.id)}
							<tr class="h-11.5 border-b" data-archived={d.id}>
								<td class="truncate pr-3">
									<b class="font-medium">{d.title}</b>
									{#if d.deleted}
										<span class="ml-2.5 text-xs text-muted-foreground">
											In the trash until {until(d.deleted)}
										</span>
									{/if}
								</td>
								<td class="truncate pr-3">
									{d.ownerName}
									<span class="text-muted-foreground">{d.team ? 'team' : d.owner}</span>
								</td>
								<td class="text-muted-foreground">{when(d.edited)}</td>
								<td class="text-right">
									<Button
										variant="outline"
										size="sm"
										class="gap-1.5 text-[13px]"
										aria-label="Download archive of {d.title}"
										onclick={() => location.assign(`/api/admin/doc/${d.id}/zip`)}
									>
										<Download />Download archive
									</Button>
								</td>
							</tr>
						{:else}
							<tr><td colspan="4" class="py-4 text-muted-foreground">Nothing found</td></tr>
						{/each}
					</tbody>
				</table>
			</div>
		</main>
	{/if}
</div>
