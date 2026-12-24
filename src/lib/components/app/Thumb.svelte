<script lang="ts">
	// The first page of a document. One that was never opened here has no picture: an empty page.
	let {
		doc,
		narrow = false,
		class: className
	}: {
		doc: { id: string; picture: string | null };
		/** Shows more of a high page: the middle, where a title page has its title. */
		narrow?: boolean;
		class?: string;
	} = $props();
	let wide = $state(false);
	const width = $derived(narrow && !wide ? 'w-[60%]' : 'w-[78%]');
</script>

<span class={['flex justify-center overflow-hidden border-b bg-(--ground)', className]}>
	{#if doc.picture}
		<img
			src="/api/doc/{doc.id}/picture?at={encodeURIComponent(doc.picture)}"
			alt=""
			draggable="false"
			loading="lazy"
			class={[
				width,
				'h-fit bg-white shadow-[0_1px_3px_rgb(0_0_0/0.16)]',
				wide ? 'my-auto' : 'mt-3.5'
			]}
			onload={(e) => {
				const i = e.currentTarget as HTMLImageElement;
				wide = i.naturalWidth > i.naturalHeight;
			}}
		/>
	{:else}
		<span class={[width, 'mt-3.5 aspect-210/297 h-fit bg-white shadow-[0_1px_3px_rgb(0_0_0/0.16)]']}
		></span>
	{/if}
</span>
