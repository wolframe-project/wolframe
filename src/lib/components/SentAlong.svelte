<script lang="ts">
	// What is sent along with feedback, word for word: in the dialog, and for the admins.
	import type { Context } from '#lib/report.ts';

	let { context, class: className = '' }: { context: Context; class?: string } = $props();
</script>

<div class={['rounded-[9px] border px-3 py-2.25 text-[12.5px] leading-normal', className]}>
	<dl class="grid grid-cols-[104px_minmax(0,1fr)] gap-x-3 gap-y-0.75">
		{#each context.rows as [name, value], i (i)}
			<dt class="text-muted-foreground">{name}</dt>
			<dd class="wrap-anywhere">{value}</dd>
		{/each}
	</dl>
	{#if context.faults.length}
		<h4>Errors in the document</h4>
		{#each context.faults as f, i (i)}
			<div class="mb-1.5 wrap-anywhere">
				{f.message} <span class="text-muted-foreground">{f.where}</span>
				{#if f.line}<code class="code">{f.line}</code>{/if}
			</div>
		{/each}
	{/if}
	{#if context.trail.length}
		<h4>Technical errors in this tab</h4>
		<pre class="code">{context.trail.join('\n')}</pre>
	{/if}
</div>

<style>
	h4 {
		margin: 10px 0 4px;
		font-size: 12px;
		font-weight: 600;
		color: var(--muted-foreground);
	}
	.code {
		display: block;
		margin-top: 3px;
		padding: 3px 8px;
		border-radius: 6px;
		background: var(--muted);
		font:
			12px/1.55 ui-monospace,
			SFMono-Regular,
			Menlo,
			monospace;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
</style>
