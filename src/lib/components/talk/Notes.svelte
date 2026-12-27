<script lang="ts">
	// The notes of a step. They are written by co-writers: only ever put in as text.
	import type { Block, Inline } from '#lib/core/types.ts';

	let { blocks }: { blocks: Block[] } = $props();
</script>

{#snippet inside(all: Inline[])}
	{#each all as i, n (n)}
		{#if i.kind === 'text'}{i.text}{:else if i.kind === 'code'}<code
				class="rounded bg-background px-1.25 py-px font-mono text-[0.88em]"
			>
				{i.text}
			</code>{:else if i.kind === 'strong'}<b class="font-semibold">
				{@render inside(i.inline)}
			</b>{:else if i.kind === 'emph'}<i>{@render inside(i.inline)}</i>{:else}<span
				class="underline underline-offset-3"
			>
				{@render inside(i.inline)}
			</span>{/if}
	{/each}
{/snippet}

{#each blocks as b, n (n)}
	{#if b.kind === 'code'}
		<pre
			class="mb-[0.6em] overflow-x-auto rounded-lg bg-background px-2.5 py-2 font-mono text-[0.8em]">{b.text}</pre>
	{:else if b.kind === 'item'}
		<p
			class="relative mb-[0.25em] pl-[1.1em] before:absolute before:left-[0.25em] before:content-['•']"
			style:margin-left="{(b.level ?? 0) * 1.1}em"
		>
			{@render inside(b.inline)}
		</p>
	{:else}
		<p class={['mb-[0.6em]', b.kind === 'heading' && 'font-semibold']}>
			{@render inside(b.inline)}
		</p>
	{/if}
{/each}
