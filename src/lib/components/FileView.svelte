<script lang="ts">
	// A file that isn't text: a picture or a PDF is shown, and can be put into the text.
	import Download from '@lucide/svelte/icons/download';
	import { download } from '#lib/api.ts';
	import { nameOf, parentOf } from '#lib/tree.ts';
	import type { Workspace } from '#lib/workspace.svelte.ts';
	import Bytes, { typeOf } from './app/Bytes.svelte';
	import { Button } from './ui/button/index.ts';

	let { ws, path, hash }: { ws: Workspace; path: string; hash: string } = $props();

	let bytes = $state.raw<Uint8Array | null>(null);
	const type = $derived(typeOf(path));
	const size = (n: number) =>
		n < 1000 ? `${n} bytes` : n < 1e6 ? `${Math.round(n / 1000)} KB` : `${(n / 1e6).toFixed(1)} MB`;
	/** As seen from the file it is put into. */
	function insert(path: string, from: string) {
		const folder = parentOf(from);
		const inside = !folder || path.startsWith(`${folder}/`);
		const to = inside ? path.slice(folder ? folder.length + 1 : 0) : `/${path}`;
		return `#image("${to.replace(/["\\]/g, '\\$&')}")`;
	}
</script>

<div class="absolute inset-0 z-1 flex flex-col bg-background text-[13px]">
	<div class="flex items-center gap-2 px-4 py-3">
		<span class="min-w-0 flex-1 truncate">
			{path}
			{#if bytes}<span class="ml-2 text-muted-foreground">{size(bytes.length)}</span>{/if}
		</span>
		<Button
			variant="ghost"
			class="text-[13px] text-muted-foreground"
			disabled={!bytes}
			onclick={() =>
				download(nameOf(path), bytes as Uint8Array<ArrayBuffer>, 'application/octet-stream')}
		>
			<Download />Download
		</Button>
		{#if type && !ws.readOnly}
			<Button
				variant="outline"
				class="text-[13px]"
				onclick={() => {
					// this view is gone when the text file is open again
					const p = path;
					void ws.insert((from) => insert(p, from));
				}}
			>
				Insert at the cursor
			</Button>
		{/if}
	</div>
	<div class="min-h-0 flex-1 p-6"><Bytes {path} {hash} load={ws.blob} bind:bytes /></div>
</div>
