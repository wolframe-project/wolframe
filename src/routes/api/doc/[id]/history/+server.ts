import { need } from '#lib/server/access.ts';
import { versions } from '#lib/server/history.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) => {
	need(event, 'write');
	return Response.json(versions(event.params.id), { headers: { 'cache-control': 'no-store' } });
};
