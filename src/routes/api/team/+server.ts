import { object, refusable, title } from '#lib/server/http.ts';
import { createTeam, teams } from '#lib/server/teams.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals }) => Response.json(teams(locals.user.name));

export const POST: RequestHandler = async ({ locals, request }) => {
	const b = await object(request);
	const id = refusable(() =>
		createTeam(locals.user.name, title(b.name, 'New team'), String(b.ns ?? ''))
	);
	return Response.json({ id });
};
