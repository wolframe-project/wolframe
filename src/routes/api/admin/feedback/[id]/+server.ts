import { needAdmin } from '#lib/server/admin.ts';
import { mark, one, remove } from '#lib/server/feedback.ts';
import { object } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

const answer = (v: unknown) => Response.json(v, { headers: { 'cache-control': 'no-store' } });

export const GET: RequestHandler = (event) => {
	needAdmin(event);
	return answer(one(event.params.id));
};
export const PATCH: RequestHandler = async (event) => {
	const admin = needAdmin(event);
	return answer(mark(admin, event.params.id, await object(event.request, 1000)));
};
export const DELETE: RequestHandler = (event) => {
	needAdmin(event);
	remove(event.params.id);
	return answer({});
};
