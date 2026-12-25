<script lang="ts">
	// A name being changed where it stands. Enter and leaving the field take it, Escape doesn't.
	let {
		value,
		done,
		label = 'New name',
		class: className
	}: {
		value: string;
		/** Null = leave it as it is. False keeps the field open. */
		done: (name: string | null) => boolean | void;
		/** Also shown while it is empty, if it isn't the usual one. */
		label?: string;
		class?: string;
	} = $props();

	// svelte-ignore state_referenced_locally (only what it starts with)
	let text = $state(value);
	let over = false;

	function finish(take: boolean) {
		if (over) return;
		over = true;
		const name = text.trim();
		if (done(take && name && name !== value ? name : null) === false) over = false;
	}
	function start(el: HTMLInputElement) {
		el.focus();
		// without the ending of a file
		const dot = value.lastIndexOf('.');
		el.setSelectionRange(0, dot > 0 && !/\s/.test(value.slice(dot)) ? dot : value.length);
	}
</script>

<input
	data-rename
	aria-label={label}
	placeholder={label === 'New name' ? undefined : label}
	class={className}
	bind:value={text}
	{@attach start}
	onblur={(e) => {
		// a menu that closes takes the focus for a moment, and gives it back
		const el = e.currentTarget;
		setTimeout(() => document.activeElement !== el && finish(true), 50);
	}}
	onclick={(e) => (e.preventDefault(), e.stopPropagation())}
	onkeydown={(e) => {
		e.stopPropagation();
		if (e.isComposing) return;
		if (e.key === 'Enter' || e.key === 'Escape') {
			e.preventDefault();
			finish(e.key === 'Enter');
		}
	}}
/>
