// A document's edits as server-sent events.
import { access } from './access.ts';
import { listen, state, updatesAfter, type Stored } from './docs.ts';

const HEARTBEAT = 30_000;
/** Then the browser connects again, which passes Authelia once more. */
const LIFETIME = 5 * 60_000;

const open = new Set<() => void>();
/** The server waits for open requests before it stops, and a stream is one. */
export const closeStreams = () => {
	for (const close of [...open]) close();
};

/** After somebody's role changed, anywhere: ends the streams of whoever has another one now. Their
 *  browsers then ask for the state, and hear what it is. */
export function recheck() {
	for (const check of [...checks]) check();
}
const checks = new Set<() => void>();

export function stream(id: string, user: string, after: number, client?: string): Response {
	const enc = new TextEncoder();
	const role = access(user, id);
	let close = () => {};
	const body = new ReadableStream<Uint8Array>({
		start(c) {
			const say = (s: string) => c.enqueue(enc.encode(s));
			const send = (e: Stored) => {
				if (!access(user, id)) return close(); // removed from the document meanwhile
				if (client && e.client === client) return;
				say(`id: ${e.seq}\ndata: ${e.data.toBase64()}\n\n`);
			};
			const stop = listen(id, send);
			const beat = setInterval(() => (access(user, id) ? say(': \n\n') : close()), HEARTBEAT);
			const end = setTimeout(() => close(), LIFETIME);
			close = () => {
				if (!open.delete(close)) return;
				checks.delete(check);
				stop();
				clearInterval(beat);
				clearTimeout(end);
				try {
					c.close();
				} catch {
					// the browser was faster
				}
			};
			const check = () => access(user, id) !== role && close();
			open.add(close);
			checks.add(check);
			say('retry: 1000\n\n');
			// more than there is: this server was restored from a backup
			if (after > state(id).seq) say('event: resync\ndata: \n\n');
			else for (const u of updatesAfter(id, after)) send(u);
		},
		cancel: () => close()
	});
	return new Response(body, {
		headers: {
			'content-type': 'text/event-stream',
			'cache-control': 'no-store',
			'x-accel-buffering': 'no' // nginx would hold events back
		}
	});
}
