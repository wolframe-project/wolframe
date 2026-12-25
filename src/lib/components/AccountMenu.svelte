<script lang="ts">
	// What every ⋯ menu ends with: how the app looks, and signing out.
	import LogOut from '@lucide/svelte/icons/log-out';
	import Shield from '@lucide/svelte/icons/shield';
	import Moon from '@lucide/svelte/icons/moon';
	import File from '@lucide/svelte/icons/file';
	import { mode, setMode, userPrefersMode } from 'mode-watcher';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { prefs, remember } from '#lib/prefs.svelte.ts';
	import { signOut } from '#lib/signout.ts';
	import * as Menu from './ui/dropdown-menu/index.ts';

	let { close, pages = false }: { close?: () => Promise<void>; pages?: boolean } = $props();

	const MODES = ['system', 'light', 'dark'] as const;
	const NAMES = { system: 'System', light: 'Light', dark: 'Dark' };
	const now = $derived(userPrefersMode.current);
	const { user, logout } = $derived(page.data);
</script>

<Menu.Item
	closeOnSelect={false}
	onSelect={() => setMode(MODES[(MODES.indexOf(now) + 1) % MODES.length])}
>
	<Moon />Appearance<Menu.Shortcut>{NAMES[now]}</Menu.Shortcut>
</Menu.Item>
{#if pages && mode.current === 'dark'}
	<Menu.Item closeOnSelect={false} onSelect={() => remember({ darkPages: !prefs.darkPages })}>
		<File />Dark pages<Menu.Shortcut>{prefs.darkPages ? 'On' : 'Off'}</Menu.Shortcut>
	</Menu.Item>
{/if}
{#if user.admin && !pages}
	<Menu.Separator />
	<Menu.Item onSelect={() => goto('/admin')}><Shield />All documents of everyone</Menu.Item>
{/if}
{#if logout}
	<Menu.Separator />
	<Menu.Item onSelect={() => signOut(user.name, logout, close)}>
		<LogOut />Sign out<Menu.Shortcut>{user.display}</Menu.Shortcut>
	</Menu.Item>
{/if}
