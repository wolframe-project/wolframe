import { create, find, list } from '#lib/server/docs.ts';
import { object, title } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, url }) => {
	const q = url.searchParams.get('q');
	return q === null
		? Response.json({ user: locals.user, docs: list(locals.user.name) })
		: Response.json({ hits: find(locals.user.name, q) });
};

export const POST: RequestHandler = async ({ locals, request }) => {
	const b = await object(request);
	return Response.json({ id: create(locals.user.name, title(b.title, 'Untitled')) });
};
