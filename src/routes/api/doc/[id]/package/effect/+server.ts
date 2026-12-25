import { need } from '#lib/server/access.ts';
import { reachIn } from '#lib/server/http.ts';
import { effect } from '#lib/server/own.ts';
import type { RequestHandler } from './$types';

/** What it would mean to choose `?who=…&team=…&team=…`: who is left out, and what is missing there. */
export const GET: RequestHandler = async (event) => {
	const user = need(event, 'owner');
	const q = event.url.searchParams;
	const reach = reachIn({ who: q.get('who'), teams: q.getAll('team') });
	return Response.json(await effect(user, event.params.id, reach), {
		headers: { 'cache-control': 'no-store' }
	});
};
