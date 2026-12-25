import { error } from '@sveltejs/kit';
import { addFolder } from '#lib/server/folders.ts';
import { teamKey } from '#lib/server/teams.ts';
import { folderId, object, title } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ locals, request }) => {
	const b = await object(request);
	const user = locals.user.name;
	const owner = typeof b.team === 'string' ? teamKey(b.team) : user;
	const id = addFolder(user, title(b.name, 'New folder'), folderId(b.parent), owner);
	return id ? Response.json({ id }) : error(400, 'No such folder');
};
