// The times of talks that the server doesn't have yet: without internet, or because the window was
// closed. They wait in this browser and are sent when the next talk is opened.
import { api } from './api.ts';
import { readRun, type Run } from './times.ts';

type Waiting = { user: string; doc: string; run: Run };
const KEY = 'wolframe:runs';
/** In `sessionStorage`: + the user + ':' + the document. What a reload brings back. */
export const TALK = 'wolframe:talk:';

function all(): Waiting[] {
	try {
		const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
		return Array.isArray(kept) ? kept.filter((w: Waiting) => w && readRun(w.run)) : [];
	} catch {
		return [];
	}
}
function set(to: Waiting[]) {
	try {
		if (to.length) localStorage.setItem(KEY, JSON.stringify(to));
		else localStorage.removeItem(KEY);
	} catch {
		// not allowed to keep anything
	}
}
export const of = (user: string, doc: string) =>
	all().flatMap((w) => (w.user === user && w.doc === doc ? w.run : []));
export const drop = (user: string, id: string) =>
	set(all().filter((w) => w.user !== user || w.run.id !== id));
export function keep(user: string, doc: string, run: Run) {
	set([...all().filter((w) => w.run.id !== run.id), { user, doc, run }].slice(-20));
}
/** What isn't taken stays; what the server refuses (the document is gone) goes. */
export async function send(user: string) {
	for (const { doc, run } of all().filter((w) => w.user === user)) {
		const status = await api('POST', `/api/doc/${doc}/runs`, run).then(
			() => 200,
			(e: { status?: number }) => e.status ?? 0
		);
		if (status === 200 || (status >= 400 && status < 500 && status !== 401)) drop(user, run.id);
	}
}
/** Nothing of a talk stays when somebody signs out. */
export function forget() {
	set([]);
	forgetTalks();
}
/** … in this tab. */
export function forgetTalks() {
	try {
		for (const k of Object.keys(sessionStorage))
			if (k.startsWith(TALK)) sessionStorage.removeItem(k);
	} catch {
		// switched off
	}
}
