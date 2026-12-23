import { error } from '@sveltejs/kit';
import { need } from '#lib/server/access.ts';
import { state } from '#lib/server/docs.ts';
import type { RequestHandler } from './$types';

/** What the caller lacks (`?sv=` is their state vector), and the server's own state vector. */
export const GET: RequestHandler = (event) => {
	need(event, 'read');
	const sv = event.url.searchParams.get('sv');
	let s;
	try {
		s = state(event.params.id, sv ? Uint8Array.fromBase64(sv) : undefined);
	} catch {
		error(400, 'Not a state vector');
	}
	return Response.json({ update: s.update.toBase64(), seq: s.seq, sv: s.sv.toBase64() });
};
