<script lang="ts">
	import FileText from '@lucide/svelte/icons/file-text';
	import MessageSquareWarning from '@lucide/svelte/icons/message-square-warning';
	import { page } from '$app/state';
	import FeedbackButton from '#lib/components/FeedbackButton.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { feedback, hereIs } from '#lib/feedback.svelte.ts';

	const gone = $derived(page.status === 404);
	const title = $derived(gone ? "This page doesn't exist" : "This page can't be shown");
	$effect(() =>
		hereIs({
			place: () => ({
				page: 'Error page',
				rows: [['Error', `${page.status} ${page.error?.message ?? ''}`.trim()]]
			})
		})
	);
</script>

<svelte:head><title>{title}</title></svelte:head>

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
		<span class="flex-1"></span>
		<FeedbackButton />
	</header>
	<main class="grid flex-1 place-content-center justify-items-center pb-22 text-center">
		<h1 class="mb-1.5 text-[17px] font-semibold">{title}</h1>
		<p class="mb-5 max-w-100 text-sm leading-[1.55] text-muted-foreground">
			{#if !gone}{page.error?.message}.{/if}
			{#if page.data.feedback}
				If a link in Wolframe brought you here, please tell us: the address is sent along.
			{/if}
		</p>
		<div class="flex gap-2">
			{#if page.data.feedback}
				<Button variant="outline" onclick={feedback.show}>
					<MessageSquareWarning />Send feedback…
				</Button>
			{/if}
			<Button href="/">To the documents</Button>
		</div>
	</main>
</div>
