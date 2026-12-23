import { error } from '@sveltejs/kit';
import { addFolder } from '#lib/server/folders.ts';
import { folderId, object, title } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ locals, request }) => {
	const b = await object(request);
	const id = addFolder(locals.user.name, title(b.name, 'New folder'), folderId(b.parent));
	return id ? Response.json({ id }) : error(400, 'No such folder');
};
