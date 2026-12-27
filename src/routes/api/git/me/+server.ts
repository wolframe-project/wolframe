import { object, refusable } from '#lib/server/http.ts';
import { authorOf, setAuthor } from '#lib/server/git/repo.ts';
import type { RequestHandler } from './$types';

/** The name and address in the user's commits. */
export const GET: RequestHandler = ({ locals }) => Response.json(authorOf(locals.user));
export const PUT: RequestHandler = async ({ locals, request }) => {
	const { name, email } = await object(request, 10_000);
	refusable(() => setAuthor(locals.user.name, name, email));
	return Response.json(authorOf(locals.user));
};
