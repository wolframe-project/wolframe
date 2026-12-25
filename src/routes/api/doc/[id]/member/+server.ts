import { need } from '#lib/server/access.ts';
import { people } from '#lib/server/teams.ts';
import type { RequestHandler } from './$types';

/** Who can open it. */
export const GET: RequestHandler = (event) => {
	need(event, 'read');
	return Response.json(people(event.params.id), { headers: { 'cache-control': 'no-store' } });
};
