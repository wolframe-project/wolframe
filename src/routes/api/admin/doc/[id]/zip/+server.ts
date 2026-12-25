import { error } from '@sveltejs/kit';
import { keeper, needAdmin } from '#lib/server/admin.ts';
import { download } from '#lib/server/download.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) => {
	const admin = needAdmin(event);
	const { id } = event.params;
	const as = keeper(id);
	if (!as) error(404, 'Not found');
	console.log(`${new Date().toISOString()} archive: ${admin} downloads ${id}`);
	return download(as, id);
};
