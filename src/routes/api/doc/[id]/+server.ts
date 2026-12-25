import { error } from '@sveltejs/kit';
import { need } from '#lib/server/access.ts';
import { now } from '#lib/server/db.ts';
import { info, setDeleted, setMeta } from '#lib/server/docs.ts';
import { tell } from '#lib/server/here.ts';
import { object, title } from '#lib/server/http.ts';
import { recheck } from '#lib/server/events.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
	Response.json(info(need(event, 'read'), event.params.id));

export const PATCH: RequestHandler = async (event) => {
	const user = need(event, 'write');
	const b = await object(event.request);
	if (b.main !== undefined && typeof b.main !== 'string') error(400, 'Not a file id');
	setMeta(event.params.id, {
		title: b.title === undefined ? undefined : title(b.title, 'Untitled'),
		main: b.main
	});
	tell(event.params.id, 'meta', null);
	return Response.json(info(user, event.params.id));
};

/** Into the trash, for 30 days. */
export const DELETE: RequestHandler = (event) => {
	const user = need(event, 'owner');
	setDeleted(event.params.id, now());
	recheck();
	return Response.json(info(user, event.params.id));
};
