<script lang="ts">
	// Errors and warnings, below the source. Not there when there are none.
	import CircleX from '@lucide/svelte/icons/circle-x';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import type { Diagnostic } from '#lib/core/types.ts';
	import { actions } from '#lib/editor/fixing.ts';
	import type { Workspace } from '#lib/workspace.svelte.ts';
	import MoreMenu from './app/MoreMenu.svelte';
	import Said from './app/Said.svelte';
	import { Button } from './ui/button/index.ts';
	import * as Menu from './ui/dropdown-menu/index.ts';

	let { ws }: { ws: Workspace } = $props();

	let open = $state(true);
	const all = $derived(
		(ws.compiler?.problems ?? []).toSorted(
			(a, b) => +(b.severity === 'error') - +(a.severity === 'error')
		)
	);
	const errors = $derived(all.filter((p) => p.severity === 'error').length);
	const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

	const show = (p: Diagnostic) => p.path && ws.goto(p.path, p.from);
	function where(p: Diagnostic) {
		if (!p.path) return '';
		const text = ws.files.find((f) => '/' + f.path === p.path)?.text;
		if (!text) return p.path.replace(/^\//, '');
		return `${p.path.slice(1)}:${text.toString().slice(0, p.from).split('\n').length}`;
	}
</script>

{#snippet place(p: Diagnostic)}
	<span class="font-mono text-xs text-muted-foreground">{where(p)}</span>
{/snippet}

{#if all.length}
	<section class="flex max-h-2/5 shrink-0 flex-col border-t text-[13px]" aria-label="Problems">
		<button
			class="flex h-9.5 shrink-0 items-center gap-2 px-4 text-left"
			aria-expanded={open}
			onclick={() => (open = !open)}
		>
			{#if errors}
				<CircleX class="size-4 text-destructive" />
				<b class="font-medium">{count(errors, 'error')}</b>
			{:else}<TriangleAlert class="size-4 text-muted-foreground" />{/if}
			{#if all.length > errors}
				<span class="text-muted-foreground">{count(all.length - errors, 'warning')}</span>
			{/if}
			<ChevronDown class={['ml-auto size-4 text-muted-foreground', !open && 'rotate-180']} />
		</button>
		{#if open}
			<div class="min-h-0 overflow-auto">
				{#each all as p, i (i)}
					{const all = $derived(actions(ws, p))}
					<div class="flex items-center border-t hover:bg-muted">
						<button
							class="flex min-w-0 flex-1 items-baseline gap-2.5 px-4 py-1.75 text-left"
							onclick={() => show(p)}
						>
							{#if p.severity === 'error'}
								<CircleX class="size-3.5 shrink-0 translate-y-0.5 text-destructive" />
							{:else}<TriangleAlert
									class="size-3.5 shrink-0 translate-y-0.5 text-muted-foreground"
								/>{/if}
							<span class="min-w-0 flex-1 wrap-anywhere">
								<Said text={p.message} />
								{#each p.hints as hint, i (i)}
									<span class="block text-muted-foreground"><Said text={hint} /></span>
								{/each}
							</span>
							{#if !all.length}{@render place(p)}{/if}
						</button>
						{#if all.length > 1}
							<MoreMenu
								title="Fix"
								label="Fix: {p.message}"
								text="Fix"
								class="h-7 border border-line2 bg-background px-2.5 text-[12.5px]"
							>
								{#each all as { label, run } (label)}
									<Menu.Item onSelect={run}><span><Said text={label} /></span></Menu.Item>
								{/each}
							</MoreMenu>
						{:else if all.length}
							<Button
								variant="outline"
								class="h-7 px-2.5 text-[12.5px] whitespace-pre"
								onclick={all[0].run}
							>
								<Said text={all[0].label} />
							</Button>
						{/if}
						{#if all.length}
							<button class="min-w-19 px-4 text-right" tabindex="-1" onclick={() => show(p)}>
								{@render place(p)}
							</button>
						{/if}
						{#if p.restore}
							<Button variant="outline" class="mr-4" onclick={() => ws.restorePackage(p.restore!)}>
								Restore
							</Button>
						{/if}
					</div>
				{/each}
			</div>
		{/if}
	</section>
{/if}
