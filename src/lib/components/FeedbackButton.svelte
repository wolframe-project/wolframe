<script lang="ts">
	// At the top of every page, once somebody can read what is sent.
	import MessageSquareWarning from '@lucide/svelte/icons/message-square-warning';
	import { page } from '$app/state';
	import { feedback } from '#lib/feedback.svelte.ts';
</script>

{#if page.data.feedback}
	<button
		title="Send feedback"
		aria-label="Send feedback"
		aria-haspopup="dialog"
		aria-expanded={feedback.open}
		class="grid size-8.5 shrink-0 place-items-center rounded-lg text-muted-foreground outline-hidden hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-muted aria-expanded:text-foreground"
		onclick={feedback.show}
	>
		<MessageSquareWarning class="size-4" />
	</button>
{/if}
