<script lang="ts">
	import DocList from '#lib/components/DocList.svelte';
	import { hereIs } from '#lib/feedback.svelte.ts';

	$effect(() => hereIs({ place: () => ({ page: 'Documents' }) }));
</script>

<div class="flex h-dvh flex-col"><DocList /></div>
