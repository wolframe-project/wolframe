import { error } from '@sveltejs/kit';
import { need } from '#lib/server/access.ts';
import { blobPath } from '#lib/server/db.ts';
import { hasBlob } from '#lib/server/docs.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) => {
	need(event, 'read');
	const { id, hash } = event.params;
	if (!hasBlob(id, hash)) error(404, 'Not found');
	return new Response(Bun.file(blobPath(hash)), {
		headers: {
			// only bytes: an uploaded SVG or HTML file must never run as a page of ours
			'content-type': 'application/octet-stream',
			'content-security-policy': "default-src 'none'; sandbox",
			'x-content-type-options': 'nosniff',
			'cache-control': 'private, max-age=31536000, immutable'
		}
	});
};
