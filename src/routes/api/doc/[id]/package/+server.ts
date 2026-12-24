import { need } from '#lib/server/access.ts';
import { status } from '#lib/server/own.ts';
import type { RequestHandler } from './$types';

/** What the document is as a package; null if it isn't one. */
export const GET: RequestHandler = (event) =>
	Response.json(status(need(event, 'read'), event.params.id), {
		headers: { 'cache-control': 'no-store' }
	});
