import { needAdmin } from '#lib/server/admin.ts';
import { fresh } from '#lib/server/feedback.ts';
import type { RequestHandler } from './$types';

/** How many nobody has opened yet. */
export const GET: RequestHandler = (event) => {
	needAdmin(event);
	return Response.json(fresh(), { headers: { 'cache-control': 'no-store' } });
};
