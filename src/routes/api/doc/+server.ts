import { error } from '@sveltejs/kit';
import { create, find, list } from '#lib/server/docs.ts';
import { folders, place } from '#lib/server/folders.ts';
import { folderId, object, ownerIn, title } from '#lib/server/http.ts';
import { isName } from '#lib/package.ts';
import { fromTemplate, newPackage } from '#lib/server/own.ts';
import { teams } from '#lib/server/teams.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, url }) => {
	const q = url.searchParams.get('q');
	return q === null
		? Response.json({
				user: locals.user,
				docs: list(locals.user.name),
				folders: folders(locals.user.name),
				teams: teams(locals.user.name)
			})
		: Response.json({ hits: find(locals.user.name, q) });
};

export const POST: RequestHandler = async ({ locals, request }) => {
	const b = await object(request);
	const name = title(b.title, 'Untitled');
	const user = locals.user.name;
	const owner = ownerIn(user, b.team);
	if (b.package !== undefined && !(typeof b.package === 'string' && isName(b.package)))
		error(400, 'Not a name for a package');
	const id = b.package
		? newPackage(user, String(b.package), b.template === true, owner)
		: b.template === undefined
			? create(user, name, undefined, owner)
			: ((await fromTemplate(user, name, String(b.template), owner)) ??
				error(404, 'There is no such template.'));
	place(user, id, folderId(b.folder)); // one that is gone meanwhile: the top
	return Response.json({ id });
};
