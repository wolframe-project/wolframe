import { need } from '#lib/server/access.ts';
import { copy, info } from '#lib/server/docs.ts';
import { object, ownerIn, title } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async (event) => {
	const user = need(event, 'read');
	const b = await object(event.request);
	const { id } = event.params;
	return Response.json({
		id: copy(user, id, title(b.title, `${info(user, id)!.title} (copy)`), ownerIn(user, b.team))
	});
};
