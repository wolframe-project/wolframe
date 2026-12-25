import { error } from '@sveltejs/kit';
import { need } from '#lib/server/access.ts';
import { isEdit, markBack } from '#lib/server/history.ts';
import { object } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** The next edit goes back to the version `seq`; the browser makes it. */
export const POST: RequestHandler = async (event) => {
	need(event, 'write');
	const { seq } = await object(event.request);
	const user = need(event, 'write');
	if (typeof seq !== 'number' || !isEdit(event.params.id, seq)) error(404, 'Not found');
	markBack(user, event.params.id, seq);
	return Response.json({});
};
