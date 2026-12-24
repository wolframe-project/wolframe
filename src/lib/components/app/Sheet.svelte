<script lang="ts">
	// A dialog with a title, something to fill in, and buttons.
	import type { Snippet } from 'svelte';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';

	let {
		open,
		title,
		close,
		wide = false,
		children,
		buttons
	}: {
		open: boolean;
		title: string;
		close: () => void;
		wide?: boolean;
		children: Snippet;
		buttons: Snippet;
	} = $props();
</script>

<Dialog.Root bind:open={() => open, (o) => !o && close()}>
	<Dialog.Content
		showCloseButton={false}
		aria-describedby={undefined}
		class={['block rounded-[14px] p-5 text-[13px]', wide ? 'sm:max-w-[680px]' : 'sm:max-w-[440px]']}
	>
		<Dialog.Title class="text-[15px] leading-5 font-semibold wrap-anywhere">{title}</Dialog.Title>
		{@render children()}
		<div class="mt-5 flex items-center justify-end gap-2">{@render buttons()}</div>
	</Dialog.Content>
</Dialog.Root>
