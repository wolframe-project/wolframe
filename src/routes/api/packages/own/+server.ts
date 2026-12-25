import { need } from '#lib/server/access.ts';
import { ownerIn } from '#lib/server/http.ts';
import { ownPackages, type Where } from '#lib/server/own.ts';
import type { RequestHandler } from './$types';

/** All packages of our own that can be imported in `?doc=`, or in new documents of `?team=`;
 *  without either, in the user's own. */
export const GET: RequestHandler = (event) => {
	const { url, locals } = event;
	const [doc, team] = [url.searchParams.get('doc'), url.searchParams.get('team')];
	const user = locals.user.name;
	const where: Where = doc ? { doc } : { owner: ownerIn(user, team) };
	if (doc) need({ locals, params: { id: doc } }, 'read');
	return Response.json(ownPackages(user, where), { headers: { 'cache-control': 'no-store' } });
};
