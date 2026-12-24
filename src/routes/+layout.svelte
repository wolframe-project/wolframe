<script lang="ts">
	import './layout.css';
	import { ModeWatcher } from 'mode-watcher';
	import ChoiceDialog from '#lib/components/app/ChoiceDialog.svelte';
	import { Toaster } from '#lib/components/ui/sonner/index.ts';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head><title>Wolframe</title></svelte:head>

<!-- its script for the first moment would be blocked by our policy; app.html says it instead -->
<ModeWatcher disableHeadScriptInjection />
<Toaster position="bottom-center" />
<ChoiceDialog />
{@render children()}
