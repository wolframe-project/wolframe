import { error } from '@sveltejs/kit';
import { need } from '#lib/server/access.ts';
import { picture, setPicture } from '#lib/server/folders.ts';
import { body } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** `?at=` in the address changes with the picture. */
export const GET: RequestHandler = (event) => {
	need(event, 'read');
	const p = picture(event.params.id) ?? error(404, 'Not found');
	return new Response(p.data as Uint8Array<ArrayBuffer>, {
		headers: {
			'content-type': p.type,
			'x-content-type-options': 'nosniff',
			'cache-control': 'private, max-age=31536000, immutable'
		}
	});
};

export const PUT: RequestHandler = async (event) => {
	need(event, 'write');
	const bytes = await body(event.request, 300 * 1024);
	need(event, 'write');
	if (!setPicture(event.params.id, bytes)) error(400, 'Not a WebP or PNG picture');
	return Response.json({});
};
