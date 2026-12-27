// The last things that went wrong in this tab, for feedback (`feedback.svelte.ts`). Whoever sends it
// sees them first. Never what was typed or searched for.
const KEPT = 10;
const LONG = 300;
let all: string[] = [];

export function note(what: string, at = new Date()) {
	const line = `${at.toTimeString().slice(0, 8)}  ${what.replace(/\s+/g, ' ').trim().slice(0, LONG)}`;
	all = [...all, line].slice(-KEPT);
}
/** A request that failed; 0 = no answer. */
export const noteRequest = (method: string, url: string, status: number) =>
	note(`${method} ${url.split(/[?#]/, 1)[0]}  ${status || 'no answer'}`);

/** Oldest first. */
export const trail = () => all;
