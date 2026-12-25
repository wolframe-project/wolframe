import { error } from '@sveltejs/kit';
import { need } from '#lib/server/access.ts';
import { info } from '#lib/server/docs.ts';
import { place } from '#lib/server/folders.ts';
import { folderId, object } from '#lib/server/http.ts';
import { mayPut } from '#lib/server/teams.ts';
import type { RequestHandler } from './$types';

/** Into a folder of its owner's, `{ folder: null }` = the top. */
export const PUT: RequestHandler = async (event) => {
	const user = need(event, 'read');
	const { folder } = await object(event.request);
	if (!mayPut(user, info(user, event.params.id)!.owner)) error(403, 'Not allowed');
	if (!place(user, event.params.id, folderId(folder))) error(400, 'No such folder');
	return Response.json({});
};
