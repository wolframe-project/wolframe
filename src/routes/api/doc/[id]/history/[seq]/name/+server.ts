import { error } from '@sveltejs/kit';
import { need } from '#lib/server/access.ts';
import { isEdit, setName } from '#lib/server/history.ts';
import { object, title } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const PUT: RequestHandler = async (event) => {
	need(event, 'write');
	const { name } = await object(event.request);
	const user = need(event, 'write');
	const text = title(name, '').slice(0, 100);
	if (!text) error(400, 'Which name?');
	return set(user, event.params, text);
};
export const DELETE: RequestHandler = (event) => set(need(event, 'write'), event.params, null);

function set(user: string, { id, seq }: { id: string; seq: string }, name: string | null) {
	if (!isEdit(id, Number(seq))) error(404, 'Not found');
	setName(user, id, Number(seq), name);
	return Response.json({});
}
