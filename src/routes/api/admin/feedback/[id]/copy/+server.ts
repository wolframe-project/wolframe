import { error } from '@sveltejs/kit';
import { needAdmin } from '#lib/server/admin.ts';
import { blobPath } from '#lib/server/db.ts';
import { blobOf } from '#lib/server/feedback.ts';
import type { RequestHandler } from './$types';

/** The document as it was when the feedback was sent, as a ZIP. */
export const GET: RequestHandler = async (event) => {
	const admin = needAdmin(event);
	const { id } = event.params;
	const file = Bun.file(blobPath(blobOf(id, 'copy')));
	if (!(await file.exists())) error(404, 'It is no longer there');
	console.log(`${new Date().toISOString()} feedback: ${admin} downloads the copy of ${id}`);
	return new Response(file, {
		headers: {
			'content-type': 'application/zip',
			'content-disposition': `attachment; filename="feedback-${id.slice(0, 8)}.zip"`,
			'x-content-type-options': 'nosniff',
			'cache-control': 'no-store'
		}
	});
};
