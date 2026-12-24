// The routes for Commonplace, which asks from server to server, past Authelia: they check only
// their own token (`API_TOKEN`), and only read. Without the variable they aren't there.
import { error } from '@sveltejs/kit';
import { same } from './access.ts';
import { db } from './db.ts';
import type { DocInfo } from './docs.ts';

const ROUTES = ['/api/list', '/api/search', '/api/picture'];

/** The answer to a request without the right token, null to let it through, undefined for any other
 *  route. By the route's id: `/api/%6cist` is the same route. */
export function tokenRoute(route: string | null, req: Request): Response | null | undefined {
	if (!route || !ROUTES.includes(route)) return undefined;
	const token = process.env.API_TOKEN;
	if (!token) return new Response('Not found', { status: 404 });
	const got = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '')?.[1];
	return same(got, token) ? null : new Response('Unauthorized', { status: 401 });
}

/** Whose documents are asked for. A name never seen is an error, not somebody without documents:
 *  Commonplace would take a typo for "all of them are gone". */
export function userIn(url: URL): string {
	const user = url.searchParams.get('user');
	if (!user) error(400, 'Which user?');
	if (!db.query('SELECT 1 FROM users WHERE name = ?').get(user)) error(404, 'Unknown user');
	return user;
}

export const entry = ({ id, title, edited, picture }: DocInfo) => ({
	id,
	title,
	path: `/d/${id}`,
	edited,
	/** When its picture was made, null without one. */
	picture
});
