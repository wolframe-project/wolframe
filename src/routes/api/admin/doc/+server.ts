import { everything, needAdmin } from '#lib/server/admin.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) => {
	needAdmin(event);
	return Response.json(everything(), { headers: { 'cache-control': 'no-store' } });
};
