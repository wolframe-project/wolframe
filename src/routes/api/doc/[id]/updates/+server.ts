import { error } from '@sveltejs/kit';
import { need } from '#lib/server/access.ts';
import { append, BadUpdate, MissingEdits } from '#lib/server/docs.ts';
import { body, MAX_UPDATE } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async (event) => {
	need(event, 'write');
	const bytes = await body(event.request, MAX_UPDATE);
	const user = need(event, 'write'); // reading may have taken a while
	const client = event.url.searchParams.get('client') ?? undefined;
	try {
		return Response.json({ seq: append(event.params.id, user, bytes, client) });
	} catch (e) {
		if (e instanceof BadUpdate) error(400, e.message);
		if (e instanceof MissingEdits) error(409, e.message);
		throw e;
	}
};
