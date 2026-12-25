import { need } from '#lib/server/access.ts';
import { info } from '#lib/server/docs.ts';
import { recheck } from '#lib/server/events.ts';
import { tell } from '#lib/server/here.ts';
import { object, refusable } from '#lib/server/http.ts';
import { moveTo, teamKey } from '#lib/server/teams.ts';
import type { RequestHandler } from './$types';

/** Into a team, `{ team: null }` = out of it, to the user. */
export const PUT: RequestHandler = async (event) => {
	need(event, 'owner');
	const { team } = await object(event.request);
	const user = need(event, 'owner');
	refusable(() => moveTo(user, event.params.id, typeof team === 'string' ? teamKey(team) : user));
	recheck();
	const now = info(user, event.params.id)!;
	tell(now.id, 'meta', { owner: now.owner });
	return Response.json(now);
};
