<script lang="ts">
	// The key on a button that does the same.
	let { children } = $props();
</script>

<kbd
	class="min-w-4.5 rounded-[5px] bg-foreground/8 px-1.25 text-center font-sans text-[11.5px]/4.5 font-medium text-muted-foreground in-aria-pressed:bg-primary-foreground/20 in-aria-pressed:text-primary-foreground"
>
	{@render children()}
</kbd>
