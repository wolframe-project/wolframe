import { error } from '@sveltejs/kit';
import { recheck } from '#lib/server/events.ts';
import { object, refusable } from '#lib/server/http.ts';
import { removeTeamMember, setTeamMember, team } from '#lib/server/teams.ts';
import type { RequestHandler } from './$types';

export const PUT: RequestHandler = async ({ locals, params, request }) => {
	const me = locals.user.name;
	const t = team(me, params.id) ?? error(404, 'Not found');
	const { role } = await object(request);
	if (role !== 'admin' && role !== 'write' && role !== 'read') error(400, 'Not a role');
	refusable(() => setTeamMember(me, t.id, params.user, role));
	recheck();
	return Response.json(team(me, t.id));
};

/** `null` is the answer to whoever left. */
export const DELETE: RequestHandler = ({ locals, params }) => {
	const me = locals.user.name;
	const t = team(me, params.id) ?? error(404, 'Not found');
	refusable(() => removeTeamMember(me, t.id, params.user));
	recheck();
	return Response.json(team(me, t.id));
};
