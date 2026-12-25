import { need } from '#lib/server/access.ts';
import { object, reachIn, refusable } from '#lib/server/http.ts';
import { setReach, status } from '#lib/server/own.ts';
import type { RequestHandler } from './$types';

/** What the document is as a package; null if it isn't one. */
export const GET: RequestHandler = (event) =>
	Response.json(status(need(event, 'read'), event.params.id), {
		headers: { 'cache-control': 'no-store' }
	});

/** Where its releases may be used. */
export const PATCH: RequestHandler = async (event) => {
	need(event, 'owner');
	const reach = reachIn((await object(event.request)).reach);
	const user = need(event, 'owner');
	refusable(() => setReach(user, event.params.id, reach));
	return Response.json(status(user, event.params.id));
};
