<script lang="ts">
	// The dialog behind the feedback button, once for the whole app. State: `feedback.svelte.ts`.
	import Check from '@lucide/svelte/icons/check';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import CircleX from '@lucide/svelte/icons/circle-x';
	import ImageIcon from '@lucide/svelte/icons/image';
	import X from '@lucide/svelte/icons/x';
	import { toast } from 'svelte-sonner';
	import { signIn } from '#lib/api.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { feedback as f } from '#lib/feedback.svelte.ts';
	import { KINDS, MAX_PICTURE, MAX_TEXT, pictureType } from '#lib/report.ts';
	import Kinds from './Kinds.svelte';
	import SentAlong from './SentAlong.svelte';
	import { Button } from './ui/button/index.ts';

	const ASKS = {
		Problem: 'What did you do, what happened, and what did you expect?',
		Idea: 'What would you like to do, and what is in the way today?',
		Other: 'What do you want to say?'
	};
	let details = $state(false);
	/** Where the focus was before. */
	let from: HTMLElement | null = null;
	let input = $state<HTMLInputElement>();
	let field = $state<HTMLTextAreaElement>();

	const shown = $derived(
		f.picture && URL.createObjectURL(new Blob([f.picture], { type: pictureType(f.picture)! }))
	);
	$effect(() => {
		const url = shown;
		return () => void (url && URL.revokeObjectURL(url));
	});
	async function take(file: File | undefined) {
		if (!file || f.sending) return;
		if (file.size > MAX_PICTURE) return void toast('The picture is larger than 10 MB');
		const bytes = new Uint8Array(await file.arrayBuffer());
		if (!pictureType(bytes)) return void toast('Only PNG, JPEG and WebP pictures can be sent');
		if (!f.sending) f.picture = bytes;
	}
	const send = async () => {
		if (await f.send()) toast('Thank you, the admins can see it now');
	};
	const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
</script>

<!-- also beside the dialog: the pages behind take files, too, or the browser would show it -->
<svelte:window
	ondragovercapture={(e) => {
		if (!f.open || !hasFiles(e)) return;
		e.preventDefault();
		e.stopPropagation();
	}}
	ondropcapture={(e) => {
		if (!f.open || !hasFiles(e)) return;
		e.preventDefault();
		e.stopPropagation();
		void take(e.dataTransfer!.files[0]);
	}}
/>

<!-- (Escape doesn't stop what is being sent: that has to be meant) -->
<Dialog.Root bind:open={() => f.open, (o) => f.sending || (f.open = o)}>
	<Dialog.Content
		showCloseButton={false}
		aria-describedby={undefined}
		class="block max-h-[calc(100dvh-2rem)] overflow-auto rounded-[14px] p-5 pb-4.5 text-[13px] sm:max-w-[560px]"
		onOpenAutoFocus={(e) => {
			e.preventDefault();
			details = false;
			from = document.activeElement as HTMLElement | null;
			field?.focus();
		}}
		onCloseAutoFocus={(e) => {
			e.preventDefault();
			// (from quick open there was nothing with the focus)
			const back = from?.isConnected && from !== document.body ? from : null;
			(back ?? document.querySelector<HTMLElement>('.cm-content'))?.focus();
		}}
		onpaste={(e: ClipboardEvent) => {
			const file = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'));
			// with text it was copied from Word or a spreadsheet, and is a picture of that
			if (!file || e.clipboardData!.getData('text/plain').trim()) return;
			e.preventDefault();
			void take(file);
		}}
	>
		<Dialog.Title class="mb-3.5 text-[15px] leading-5 font-semibold">Send feedback</Dialog.Title>
		<Kinds
			label="Kind"
			all={KINDS}
			value={f.kind}
			disabled={f.sending}
			choose={(k) => {
				f.kind = k;
				f.keep();
			}}
		/>
		<textarea
			bind:this={field}
			bind:value={f.text}
			oninput={() => f.keep()}
			onkeydown={(e) => {
				if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void send();
			}}
			aria-label="Your message"
			placeholder={ASKS[f.kind]}
			maxlength={MAX_TEXT}
			readonly={f.sending}
			class="mt-3 block h-33 w-full resize-none rounded-[9px] border border-line2 bg-background px-3 py-2.5 leading-[1.55] outline-none placeholder:text-muted-foreground focus:border-ring focus:ring-2 focus:ring-ring/45"
		></textarea>
		<div class="mt-2 flex min-h-8 items-center gap-2.5 text-muted-foreground">
			{#if shown}
				<div
					class="relative h-20.5 w-33 overflow-hidden rounded-[7px] bg-(--ground) ring-1 ring-line2"
				>
					<img src={shown} alt="What is sent along" class="size-full object-contain" />
					<button
						class="absolute top-1 right-1 grid size-5.5 place-items-center rounded-md bg-popover text-foreground ring-1 ring-border outline-none focus-visible:ring-2 focus-visible:ring-ring"
						title="Remove the picture"
						aria-label="Remove the picture"
						disabled={f.sending}
						onclick={() => (f.picture = null)}
					>
						<X class="size-3.25" />
					</button>
				</div>
			{:else}
				<Button
					variant="outline"
					size="sm"
					class="h-7.5 text-[13px] text-foreground"
					disabled={f.sending}
					onclick={() => input?.click()}
				>
					<ImageIcon />Add a picture…
				</Button>
				<span>or paste or drop one here</span>
			{/if}
		</div>
		<input
			bind:this={input}
			type="file"
			accept="image/png,image/jpeg,image/webp"
			class="hidden"
			aria-label="Picture"
			onchange={(e) => {
				void take(e.currentTarget.files?.[0]);
				e.currentTarget.value = '';
			}}
		/>
		{#if f.canCopy}
			<label
				class={[
					'mt-3.5 flex gap-2.5 rounded-[10px] bg-muted px-3.25 py-3 leading-normal',
					f.tooBig && 'text-muted-foreground'
				]}
			>
				<span class="relative mt-0.5 size-4.25 shrink-0">
					<input
						type="checkbox"
						class="peer size-full appearance-none rounded-[5px] border-[1.5px] border-ring bg-background outline-none checked:border-primary checked:bg-primary focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
						disabled={f.tooBig || f.sending}
						aria-label="Send a copy of this document along"
						aria-describedby="feedback-copy"
						bind:checked={() => f.ticked, (on) => void f.tick(on)}
					/>
					<Check
						class="pointer-events-none absolute inset-0 m-auto hidden size-3 stroke-3 text-primary-foreground peer-checked:block"
					/>
				</span>
				<span>
					<b class="font-semibold">Send a copy of this document along</b>
					{#if !f.tooBig}
						<span
							class="ml-1 inline-block h-4.75 rounded-[5px] bg-primary px-1.75 align-[1px] text-[11px] leading-4.75 font-semibold text-primary-foreground"
						>
							Highly recommended
						</span>
					{/if}
					<small id="feedback-copy" class="mt-0.5 block text-[12.5px] text-muted-foreground">
						{#if f.tooBig}
							Not possible, it is larger than 50 MB. The admins get only the lines that the errors
							are about.
						{:else}
							Without it, a problem often can't be found again. Only the admins can see it, and it
							is deleted 30 days after they are done with your message.
						{/if}
					</small>
				</span>
			</label>
		{/if}
		<button
			class="mt-3.5 flex items-center gap-1.5 rounded-[5px] pr-1 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
			aria-expanded={details}
			onclick={() => (details = !details)}
		>
			<ChevronDown class={['size-3.5 text-muted-foreground', !details && '-rotate-90']} />
			What is sent along
		</button>
		{#if details}
			<SentAlong context={f.along} class="mt-2 max-h-58 overflow-auto" />
		{/if}
		{#if f.failed}
			<div role="alert" class="mt-3 flex gap-2 leading-normal text-destructive">
				<CircleX class="mt-0.5 size-3.75 shrink-0" />
				<span>
					{f.failed.replace(/\.$/, '')}. Nothing is lost: what you wrote stays here, also if you
					close this and come back.
				</span>
			</div>
		{/if}
		<div class="mt-4 flex justify-end gap-2">
			{#if f.failed === 'You are signed out'}
				<Button variant="outline" class="mr-auto" onclick={signIn}>Sign in</Button>
			{/if}
			<Button variant="ghost" onclick={() => f.cancel()}>Cancel</Button>
			<!-- (a button that is switched off loses the focus) -->
			<Button
				disabled={!f.text.trim() || f.copying}
				aria-disabled={f.sending}
				class="aria-disabled:opacity-50"
				onclick={send}
			>
				{f.sending ? 'Sending…' : f.failed ? 'Try again' : 'Send'}
			</Button>
		</div>
	</Dialog.Content>
</Dialog.Root>
