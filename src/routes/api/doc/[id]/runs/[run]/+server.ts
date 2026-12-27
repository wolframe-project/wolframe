import { need } from '#lib/server/access.ts';
import { removeRun } from '#lib/server/runs.ts';
import type { RequestHandler } from './$types';

export const DELETE: RequestHandler = (event) => {
	const user = need(event, 'read');
	removeRun(event.params.id, user, event.params.run);
	return Response.json({});
};
