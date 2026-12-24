import { attempt } from './api.ts';
import { choose } from './choice.svelte.ts';
import type { DocInfo } from './server/docs.ts';
import { copies, dropCopy } from './sync.ts';

/** Removes the copies in this browser and goes to Authelia's logout. Asks if there are edits that
 *  the server doesn't have. `close` closes the open document. */
export async function signOut(user: string, logout: string, close?: () => Promise<void>) {
	const all = await copies(user).catch(() => []);
	const dirty = all.filter((c) => c.dirty);
	let drop = all.filter((c) => !c.dirty);
	if (dirty.length) {
		const docs: DocInfo[] = await fetch('/api/doc', { redirect: 'manual' })
			.then((r) => r.json())
			.then((r) => r.docs)
			.catch(() => []);
		const name = docs.find((d) => d.id === dirty[0].id)?.title;
		const what =
			dirty.length > 1
				? `${dirty.length} documents have changes that are`
				: `${name ? `“${name}”` : 'A document'} has changes that are`;
		const answer = await choose(
			'Not everything has been sent',
			[
				{ value: 'delete', label: 'Delete and sign out', destructive: true },
				{ value: 'keep', label: 'Keep and sign out' }
			],
			`${what} only in this browser. Signing out and deleting them can't be undone.`
		);
		if (!answer) return;
		if (answer === 'delete') drop = all;
	}
	await close?.();
	// one that is still open in another tab can't be deleted before that is closed
	await Promise.race([
		attempt(() => Promise.all(drop.map((c) => dropCopy(user, c.id)))),
		new Promise((r) => setTimeout(r, 2000))
	]);
	location.href = logout;
}
