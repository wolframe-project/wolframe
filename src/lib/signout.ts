import { attempt } from './api.ts';
import { choose } from './choice.svelte.ts';
import { feedback } from './feedback.svelte.ts';
import type { DocInfo } from './server/docs.ts';
import { copies, dropCopy } from './sync.ts';
import { forget } from './unsent.ts';

const CHANNEL = 'wolframe:signout';
let channel: BroadcastChannel | undefined;
/** (one for the page: it doesn't hear itself) */
const others = () => (channel ??= new BroadcastChannel(CHANNEL));

/** Calls `fn` when the user signs out in another tab. */
export function onSignOut(user: string, fn: () => void): () => void {
	const heard = (e: MessageEvent) => e.data === user && fn();
	others().addEventListener('message', heard);
	return () => others().removeEventListener('message', heard);
}

// Every open document holds this lock together with the others, so it is free once all are closed.
const lock = (user: string) => `${CHANNEL}:${user}`;
/** Until the returned function is called, `signOut` in another tab waits (for a moment). */
export function holdOpen(user: string): () => void {
	let release = () => {};
	const closed = new Promise<void>((ok) => (release = ok));
	void navigator.locks.request(lock(user), { mode: 'shared' }, () => closed).catch(() => {});
	return release;
}
const allClosed = (user: string) =>
	navigator.locks
		.request(lock(user), { signal: AbortSignal.timeout(3000) }, () => {})
		.catch(() => {});

/** Removes the copies in this browser and goes to Authelia's logout. Asks if there are edits that
 *  the server doesn't have. `close` closes the open document. */
export async function signOut(user: string, logout: string, close?: () => Promise<void>) {
	const all = await copies(user).catch(() => []);
	const dirty = all.filter((c) => c.dirty);
	let everything = false;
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
		everything = answer === 'delete';
	}
	await close?.();
	feedback.forget();
	forget();
	// the other tabs leave too, and may leave something unsent behind just now
	others().postMessage(user);
	await allClosed(user);
	const drop = (await copies(user).catch(() => [])).filter((c) => everything || !c.dirty);
	await Promise.race([
		attempt(() => Promise.all(drop.map((c) => dropCopy(user, c.id)))),
		new Promise((r) => setTimeout(r, 2000))
	]);
	location.href = logout;
}
