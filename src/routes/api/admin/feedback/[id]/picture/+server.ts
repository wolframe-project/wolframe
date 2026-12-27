import { error } from '@sveltejs/kit';
import { needAdmin } from '#lib/server/admin.ts';
import { blobPath } from '#lib/server/db.ts';
import { blobOf } from '#lib/server/feedback.ts';
import { pictureType } from '#lib/report.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
	needAdmin(event);
	const file = Bun.file(blobPath(blobOf(event.params.id, 'picture')));
	if (!(await file.exists())) error(404, 'It is no longer there');
	const type = pictureType(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
	return new Response(file, {
		headers: {
			'content-type': type ?? 'application/octet-stream',
			'x-content-type-options': 'nosniff',
			'cache-control': 'no-store'
		}
	});
};
