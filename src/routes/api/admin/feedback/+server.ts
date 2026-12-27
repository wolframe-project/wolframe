import { needAdmin } from '#lib/server/admin.ts';
import { received } from '#lib/server/feedback.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) => {
	needAdmin(event);
	return Response.json(received(), { headers: { 'cache-control': 'no-store' } });
};
