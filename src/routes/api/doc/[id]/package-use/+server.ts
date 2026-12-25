import { need } from '#lib/server/access.ts';
import { unreleased } from '#lib/server/own.ts';
import type { RequestHandler } from './$types';

/** What the document needs and others may not get, as it isn't released: for the sharing dialog. */
export const GET: RequestHandler = async (event) =>
	Response.json(await unreleased(need(event, 'owner'), event.params.id), {
		headers: { 'cache-control': 'no-store' }
	});
