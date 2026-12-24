import { error } from '@sveltejs/kit';
import { info } from '#lib/server/docs.ts';
import { picture } from '#lib/server/folders.ts';
import { userIn } from '#lib/server/token.ts';
import type { RequestHandler } from './$types';

/** For Commonplace (see token.ts): the first page of a document in the user's list. */
export const GET: RequestHandler = ({ url }) => {
	const doc = info(userIn(url), url.searchParams.get('id') ?? '');
	const p = (doc && !doc.deleted && picture(doc.id)) || error(404, 'Not found');
	return new Response(p.data as Uint8Array<ArrayBuffer>, {
		headers: { 'content-type': p.type, 'x-content-type-options': 'nosniff' }
	});
};
