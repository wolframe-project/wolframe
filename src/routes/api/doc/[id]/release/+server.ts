import { error } from '@sveltejs/kit';
import { need, Refused } from '#lib/server/access.ts';
import { object, reachIn } from '#lib/server/http.ts';
import { release, status } from '#lib/server/own.ts';
import type { RequestHandler } from './$types';

/** Freezes the version that the user saw in `typst.toml`. `reach`: where it may be used from now on. */
export const POST: RequestHandler = async (event) => {
	need(event, 'owner');
	const { version, reach } = await object(event.request);
	if (typeof version !== 'string') error(400, 'Which version?');
	const user = need(event, 'owner');
	try {
		await release(user, event.params.id, version, reach === undefined ? undefined : reachIn(reach));
	} catch (e) {
		if (e instanceof Refused) error(409, e.message);
		throw e;
	}
	return Response.json(status(user, event.params.id));
};
