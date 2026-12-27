// Requests to our own server.
import { toast } from 'svelte-sonner';
import { noteRequest } from './trail.ts';

export class Failed extends Error {
	constructor(
		message: string,
		/** 0 = no answer. */
		readonly status: number
	) {
		super(message);
	}
}

/** Bytes are sent as they are, everything else as JSON. Throws `Failed`. */
export async function api<T = unknown>(
	method: string,
	url: string,
	body?: unknown,
	signal?: AbortSignal
): Promise<T> {
	const raw = body instanceof Uint8Array || body instanceof Blob;
	const r = await fetch(url, {
		method,
		signal,
		redirect: 'manual', // Authelia sends whoever isn't signed in to its page
		...(method === 'GET'
			? {}
			: {
					// SvelteKit refuses requests without one
					headers: { 'content-type': raw ? 'application/octet-stream' : 'application/json' },
					body: raw ? (body as BodyInit) : JSON.stringify(body ?? {})
				})
	}).catch(() => {
		if (!signal?.aborted) noteRequest(method, url, 0);
		throw new Failed('The server cannot be reached', 0);
	});
	if (r.type === 'opaqueredirect' || r.status === 401) throw new Failed('You are signed out', 401);
	if (!r.ok) {
		noteRequest(method, url, r.status);
		const message = await r.json().then(
			(j) => j.message,
			() => null
		);
		throw new Failed(message || `That didn't work (${r.status})`, r.status);
	}
	return r.json();
}

/** Runs it, and says so if it fails; then the answer is undefined. */
export async function attempt<T>(fn: () => Promise<T>): Promise<T | undefined> {
	try {
		return await fn();
	} catch (e) {
		if (!(e instanceof Failed)) console.error(e);
		const signedOut = e instanceof Failed && e.status === 401;
		toast((e as Error).message, {
			action: signedOut ? { label: 'Sign in', onClick: signIn } : undefined
		});
	}
}
/** In a new tab, so that what is open stays; Authelia asks there. */
export const signIn = () => window.open('/', '_blank');

/** Characters no system allows in file names. */
export const fileName = (title: string) => title.replace(/[\\/:*?"<>|]/g, '-');

export function download(name: string, data: Uint8Array<ArrayBuffer>, type: string) {
	const url = URL.createObjectURL(new Blob([data], { type }));
	Object.assign(document.createElement('a'), { href: url, download: name }).click();
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export { count } from './count.ts';

/** "x is in the trash", with a way back. */
export async function toTrash(doc: { id: string; title: string }, changed: () => unknown) {
	if (!(await attempt(() => api('DELETE', `/api/doc/${doc.id}`)))) return false;
	await changed();
	toast(`“${doc.title}” is in the trash`, {
		action: {
			label: 'Undo',
			onClick: () =>
				attempt(async () => {
					await api('POST', `/api/doc/${doc.id}/restore`);
					window.dispatchEvent(new Event(LIBRARY));
				})
		}
	});
	return true;
}
/** Sent to the window when something in the list of documents changed. */
export const LIBRARY = 'wolframe:library';
