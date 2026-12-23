import { create, find, list } from '#lib/server/docs.ts';
import { folders, place } from '#lib/server/folders.ts';
import { folderId, object, title } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, url }) => {
	const q = url.searchParams.get('q');
	return q === null
		? Response.json({
				user: locals.user,
				docs: list(locals.user.name),
				folders: folders(locals.user.name)
			})
		: Response.json({ hits: find(locals.user.name, q) });
};

export const POST: RequestHandler = async ({ locals, request }) => {
	const b = await object(request);
	const id = create(locals.user.name, title(b.title, 'Untitled'));
	place(locals.user.name, id, folderId(b.folder)); // one that is gone meanwhile: the top
	return Response.json({ id });
};
