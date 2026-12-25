import { need } from '#lib/server/access.ts';
import { move } from '#lib/server/here.ts';
import { object } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** Which file this tab has open, and where its cursor is; told to the others, never stored. */
export const POST: RequestHandler = async (event) => {
	need(event, 'read');
	const { client, cursor, file } = await object(event.request, 4096);
	const user = need(event, 'read');
	move(event.params.id, user, String(client), {
		cursor: cursor ?? null,
		file: typeof file === 'string' ? file : null
	});
	return Response.json({});
};
