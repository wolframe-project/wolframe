import { error } from '@sveltejs/kit';
import { object, refusable, title } from '#lib/server/http.ts';
import { deleteTeam, renameTeam, team } from '#lib/server/teams.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, params }) =>
	Response.json(team(locals.user.name, params.id) ?? error(404, 'Not found'));

export const PATCH: RequestHandler = async ({ locals, params, request }) => {
	const t = team(locals.user.name, params.id) ?? error(404, 'Not found');
	const { name } = await object(request);
	refusable(() => renameTeam(locals.user.name, t.id, title(name, t.name)));
	return Response.json(team(locals.user.name, t.id));
};

export const DELETE: RequestHandler = ({ locals, params }) => {
	const t = team(locals.user.name, params.id) ?? error(404, 'Not found');
	refusable(() => deleteTeam(locals.user.name, t.id));
	return Response.json({});
};
