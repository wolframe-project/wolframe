import { error } from '@sveltejs/kit';
import { fromFiles } from '#lib/server/docs.ts';
import { body, ownerIn, title } from '#lib/server/http.ts';
import { unzip } from '#lib/zip.ts';
import type { RequestHandler } from './$types';

/** A ZIP as a new document. */
export const POST: RequestHandler = async ({ locals, request, url }) => {
	const user = locals.user.name;
	ownerIn(user, url.searchParams.get('team'));
	const bytes = await body(request, 100 * 2 ** 20);
	let files;
	try {
		files = unzip(bytes);
	} catch (e) {
		error(400, (e as Error).message);
	}
	const name = title(url.searchParams.get('title') ?? undefined, 'Untitled');
	return Response.json({
		id: fromFiles(user, name, files, ownerIn(user, url.searchParams.get('team')))
	});
};
