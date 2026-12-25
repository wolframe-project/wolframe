import { error } from '@sveltejs/kit';
import * as Y from 'yjs';
import { need } from '#lib/server/access.ts';
import { isEdit, stateAt } from '#lib/server/history.ts';
import type { RequestHandler } from './$types';

/** The document as it was after this edit, as a Yjs update. */
export const GET: RequestHandler = (event) => {
	need(event, 'write');
	const seq = Number(event.params.seq);
	if (!isEdit(event.params.id, seq)) error(404, 'Not found');
	const doc = stateAt(event.params.id, seq);
	const update = Y.encodeStateAsUpdate(doc) as Uint8Array<ArrayBuffer>;
	doc.destroy();
	return new Response(update, {
		headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' }
	});
};
