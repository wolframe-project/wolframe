import { error } from '@sveltejs/kit';
import { fromFiles } from '#lib/server/docs.ts';
import { body, title } from '#lib/server/http.ts';
import { unzip } from '#lib/zip.ts';
import type { RequestHandler } from './$types';

/** A ZIP as a new document. */
export const POST: RequestHandler = async ({ locals, request, url }) => {
	const bytes = await body(request, 100 * 2 ** 20);
	let files;
	try {
		files = unzip(bytes);
	} catch (e) {
		error(400, (e as Error).message);
	}
	const name = title(url.searchParams.get('title') ?? undefined, 'Untitled');
	return Response.json({ id: fromFiles(locals.user.name, name, files) });
};
