import { need } from '#lib/server/access.ts';
import { info, setDeleted } from '#lib/server/docs.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = (event) => {
	const user = need(event, 'owner');
	setDeleted(event.params.id, null);
	return Response.json(info(user, event.params.id));
};
