import { error } from '@sveltejs/kit';
import { need } from '#lib/server/access.ts';
import { addRun, runs } from '#lib/server/runs.ts';
import type { RequestHandler } from './$types';

/** Far more than 1,000 slides need. */
const MOST = 1_000_000;

export const GET: RequestHandler = (event) => {
	const user = need(event, 'read');
	return Response.json(runs(event.params.id, user), { headers: { 'cache-control': 'no-store' } });
};
export const POST: RequestHandler = async (event) => {
	const user = need(event, 'read');
	const text = await event.request.text();
	if (text.length > MOST) error(413, 'Too large');
	let sent: unknown;
	try {
		sent = JSON.parse(text);
	} catch {
		error(400, 'This is not a run');
	}
	if (!addRun(event.params.id, user, sent)) error(400, 'This is not a run');
	return Response.json({});
};
