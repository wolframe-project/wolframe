import { need } from '#lib/server/access.ts';
import { daysKept, versions } from '#lib/server/history.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) => {
	need(event, 'write');
	return Response.json(
		{ versions: versions(event.params.id), days: daysKept() },
		{ headers: { 'cache-control': 'no-store' } }
	);
};
