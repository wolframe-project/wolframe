import { error } from '@sveltejs/kit';
import { changeFolder, removeFolder } from '#lib/server/folders.ts';
import { folderId, object, title } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const PATCH: RequestHandler = async ({ locals, params, request }) => {
	const b = await object(request);
	const ok = changeFolder(locals.user.name, params.id, {
		name: b.name === undefined ? undefined : title(b.name, 'New folder'),
		parent: b.parent === undefined ? undefined : folderId(b.parent)
	});
	return ok ? Response.json({}) : error(400, 'Not possible');
};

/** What is in it moves up. */
export const DELETE: RequestHandler = ({ locals, params }) =>
	removeFolder(locals.user.name, params.id) ? Response.json({}) : error(400, 'No such folder');
