<script lang="ts">
	import './layout.css';
	import { ModeWatcher } from 'mode-watcher';
	import ChoiceDialog from '#lib/components/app/ChoiceDialog.svelte';
	import Feedback from '#lib/components/Feedback.svelte';
	import { Toaster } from '#lib/components/ui/sonner/index.ts';
	import { feedback, lookForNews, news } from '#lib/feedback.svelte.ts';
	import { onSignOut } from '#lib/signout.ts';
	import { note } from '#lib/trail.ts';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
	$effect(() => {
		const { user, logout } = data;
		return onSignOut(user.name, () => {
			feedback.forget();
			if (logout) location.href = logout;
		});
	});
	$effect.pre(() => feedback.belongsTo(data.user.name));
	$effect(() => {
		news.fresh = data.fresh;
	});
</script>

<svelte:head><title>Wolframe</title></svelte:head>
<svelte:window
	onerror={(e) => note('message' in e ? String(e.message) : 'An error without a message')}
	onunhandledrejection={(e) => note(String(e.reason))}
/>

<svelte:document onvisibilitychange={() => data.user.admin && !document.hidden && lookForNews()} />

<!-- its script for the first moment would be blocked by our policy; app.html says it instead -->
<ModeWatcher disableHeadScriptInjection />
<Toaster position="bottom-center" />
<ChoiceDialog />
<Feedback />
{@render children()}
