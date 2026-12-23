import { error } from '@sveltejs/kit';
import { need } from '#lib/server/access.ts';
import { place } from '#lib/server/folders.ts';
import { folderId, object } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** Into a folder of the user's own, `{ folder: null }` = the top. */
export const PUT: RequestHandler = async (event) => {
	const user = need(event, 'read');
	const { folder } = await object(event.request);
	if (!place(user, event.params.id, folderId(folder))) error(400, 'No such folder');
	return Response.json({});
};
