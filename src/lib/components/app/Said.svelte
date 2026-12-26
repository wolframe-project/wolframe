<script lang="ts">
	// Text with code between ` and `.
	import { pieces } from '#lib/editor/fixing.ts';
	let { text }: { text: string } = $props();
</script>

{#each pieces(text) as p, i (i)}{#if p.code}<code class="font-mono text-xs">
			{p.text}
		</code>{:else}{p.text}{/if}{/each}
