import { error } from '@sveltejs/kit';
import { Refused } from './access.ts';
import { Unavailable } from './packages.ts';
import type { Reach } from './reach.ts';
import { mayPut, teamKey } from './teams.ts';

const MB = 2 ** 20;
export const MAX_UPDATE = 20 * MB;
export const MAX_BLOB = 50 * MB;

/** The raw request body, at most `max` bytes. (The server as a whole refuses more than
 *  `maxRequestBodySize` in vite.config.ts.) */
export async function body(request: Request, max: number): Promise<Uint8Array> {
	if (Number(request.headers.get('content-length')) > max) error(413, 'Too large');
	const bytes = new Uint8Array(await request.arrayBuffer());
	if (bytes.length > max) error(413, 'Too large');
	return bytes;
}

/** The JSON object in the body; no body counts as an empty one. */
export async function object(request: Request, max = Infinity): Promise<Record<string, unknown>> {
	const text = new TextDecoder().decode(await body(request, max));
	try {
		const v = text ? JSON.parse(text) : {};
		if (v && typeof v === 'object' && !Array.isArray(v)) return v;
	} catch {
		// said below
	}
	error(400, 'Not a JSON object');
}

/** The title in a request: a line of text, or `or` if there is none. */
export function title(v: unknown, or: string): string {
	if (v === undefined) return or;
	if (typeof v !== 'string') error(400, 'Not a title');
	return v.replace(/\s+/g, ' ').trim().slice(0, 200) || or;
}

/** A year, in seconds. */
export const FOREVER = 31_536_000;

/** An answer the browser may keep for `seconds`; 502 if what it needs from outside can't be had. */
export async function cached(get: () => Promise<Response>, seconds: number): Promise<Response> {
	try {
		const r = await get();
		r.headers.set('cache-control', `private, max-age=${seconds}`);
		return r;
	} catch (e) {
		if (!(e instanceof Unavailable)) throw e;
		console.error(e.message);
		error(502, 'Not available at the moment');
	}
}
/** A file that never changes under its name. */
export const cachedFile = (path: Promise<string | null>) =>
	cached(async () => {
		const file = (await path) ?? error(404, 'Not found');
		return new Response(Bun.file(file), {
			headers: { 'content-type': 'application/octet-stream' }
		});
	}, FOREVER);

/** Runs it; 409 with the reason if it is refused. */
export function refusable<T>(fn: () => T): T {
	try {
		return fn();
	} catch (e) {
		if (e instanceof Refused) error(409, e.message);
		throw e;
	}
}

/** Who gets what is made: the user, or the team with this id. */
export function ownerIn(user: string, team: unknown): string {
	if (team === undefined || team === null) return user;
	const owner = teamKey(String(team));
	return mayPut(user, owner) ? owner : error(403, 'You can’t put documents there.');
}

/** Where a package may be used, in a request. Whether its owner can choose that is `checkReach`'s. */
export function reachIn(v: unknown): Reach {
	const { who, teams = [] } = (v ?? {}) as { who?: Reach['who']; teams?: unknown };
	if (
		!['own', 'teams', 'all-teams', 'members', 'public'].includes(who!) ||
		!Array.isArray(teams) ||
		!teams.every((t) => typeof t === 'string')
	)
		error(400, 'Used where?');
	return { who: who!, teams };
}

/** A folder's id in a request; none means the top. */
export function folderId(v: unknown): string | null {
	if (v === undefined || v === null) return null;
	return typeof v === 'string' ? v : error(400, 'Not a folder');
}
