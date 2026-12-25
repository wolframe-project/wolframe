import { error } from '@sveltejs/kit';
import { need } from '#lib/server/access.ts';
import { recheck } from '#lib/server/events.ts';
import { object, refusable } from '#lib/server/http.ts';
import { people, removeMember, setMember } from '#lib/server/teams.ts';
import type { RequestHandler } from './$types';

export const PUT: RequestHandler = async (event) => {
	need(event, 'owner');
	const { role } = await object(event.request);
	if (role !== 'write' && role !== 'read') error(400, 'Not a role');
	const { id, user } = event.params;
	const me = need(event, 'owner');
	refusable(() => setMember(me, id, user, role));
	recheck();
	return Response.json(people(id));
};

/** Everybody can take themself out. */
export const DELETE: RequestHandler = (event) => {
	const { id, user } = event.params;
	if (need(event, 'read') !== user) need(event, 'owner');
	removeMember(id, user);
	recheck();
	return Response.json(people(id));
};
