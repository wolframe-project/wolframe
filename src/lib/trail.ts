// The last things that went wrong in this tab, for feedback (`feedback.svelte.ts`). Whoever sends it
// sees them first. Never what was typed or searched for.
const KEPT = 10;
const LONG = 300;
let all: { text: string; at: string; n: number }[] = [];

export function note(what: string, at = new Date()) {
	const text = what.replace(/\s+/g, ' ').trim().slice(0, LONG);
	// the same again takes its place: something that is tried every few seconds isn't all there is
	const before = all.find((e) => e.text === text);
	const e = { text, at: at.toTimeString().slice(0, 8), n: (before?.n ?? 0) + 1 };
	all = [...all.filter((o) => o !== before), e].slice(-KEPT);
}
/** A request that failed; 0 = no answer. */
export const noteRequest = (method: string, url: string, status: number) =>
	note(`${method} ${url.split(/[?#]/, 1)[0]}  ${status || 'no answer'}`);

/** Notes it if it failed; null = no answer. */
export function noted<R extends Response | null>(r: R, url: string, method = 'GET'): R {
	if (!r || r.status >= 400) noteRequest(method, url, r?.status ?? 0);
	return r;
}

/** Oldest first. */
export const trail = () =>
	all.map(({ text, at, n }) => `${at}  ${text}${n > 1 ? ` (${n} times)` : ''}`);
