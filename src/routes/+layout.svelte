<script lang="ts">
	import './layout.css';
	import { ModeWatcher } from 'mode-watcher';
	import ChoiceDialog from '#lib/components/app/ChoiceDialog.svelte';
	import { Toaster } from '#lib/components/ui/sonner/index.ts';
	import { onSignOut } from '#lib/signout.ts';
	import { note } from '#lib/trail.ts';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
	$effect(() => {
		const { user, logout } = data;
		return onSignOut(user.name, () => logout && (location.href = logout));
	});
</script>

<svelte:head><title>Wolframe</title></svelte:head>
<svelte:window
	onerror={(e) => note('message' in e ? String(e.message) : 'An error without a message')}
	onunhandledrejection={(e) => note(String(e.reason))}
/>

<!-- its script for the first moment would be blocked by our policy; app.html says it instead -->
<ModeWatcher disableHeadScriptInjection />
<Toaster position="bottom-center" />
<ChoiceDialog />
{@render children()}
