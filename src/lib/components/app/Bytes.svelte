<script lang="ts" module>
	const TYPES: Record<string, string> = {
		png: 'image/png',
		jpg: 'image/jpeg',
		jpeg: 'image/jpeg',
		gif: 'image/gif',
		webp: 'image/webp',
		svg: 'image/svg+xml',
		pdf: 'application/pdf'
	};
	/** What a browser can show, by the ending of the name. */
	export const typeOf = (path: string): string | undefined =>
		TYPES[path.split('.').at(-1)!.toLowerCase()];
</script>

<script lang="ts">
	// What is in a file that isn't text, as far as it can be shown.
	import { attempt } from '#lib/api.ts';
	import { nameOf } from '#lib/tree.ts';

	let {
		path,
		hash,
		load,
		bytes = $bindable(null)
	}: {
		path: string;
		hash: string;
		load: (hash: string) => Promise<Uint8Array | null>;
		bytes?: Uint8Array | null;
	} = $props();

	const type = $derived(typeOf(path));
	let url = $state('');
	$effect(() => {
		const [h, t] = [hash, type];
		let made = '';
		let old = false;
		bytes = null;
		url = '';
		void attempt(async () => {
			const b = await load(h);
			if (old) return;
			if (!b) throw new Error('The file cannot be loaded');
			bytes = b;
			if (t)
				url = made = URL.createObjectURL(new Blob([b as Uint8Array<ArrayBuffer>], { type: t }));
		});
		return () => {
			old = true;
			URL.revokeObjectURL(made);
		};
	});
</script>

<div class="grid h-full min-h-0 place-items-center">
	{#if url && type === 'application/pdf'}
		<iframe src={url} title={nameOf(path)} class="h-full w-full rounded-lg border"></iframe>
	{:else if url}
		<!-- always on white: drawings are mostly black on nothing -->
		<img
			src={url}
			alt={nameOf(path)}
			class="max-h-full min-h-0 max-w-full rounded-lg border bg-white object-contain p-5"
		/>
	{:else if bytes}
		<p class="text-muted-foreground">This kind of file can’t be shown here</p>
	{/if}
</div>
