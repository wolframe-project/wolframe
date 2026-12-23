import { need } from '#lib/server/access.ts';
import { putBlob } from '#lib/server/db.ts';
import { body, MAX_BLOB } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async (event) => {
	need(event, 'write');
	const bytes = await body(event.request, MAX_BLOB);
	need(event, 'write');
	return Response.json({ hash: putBlob(event.params.id, bytes) });
};
