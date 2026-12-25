import { need } from '#lib/server/access.ts';
import { stream } from '#lib/server/events.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) => {
	need(event, 'read');
	const q = event.url.searchParams;
	// the browser's own reconnect repeats the old address, but knows the last event
	const after = Number(event.request.headers.get('last-event-id') || q.get('after')) || 0;
	return stream(event.params.id, event.locals.user, after, q.get('client') ?? undefined);
};
