import { error } from '@sveltejs/kit';
import { access, need } from '#lib/server/access.ts';
import { state } from '#lib/server/docs.ts';
import type { RequestHandler } from './$types';

/** What the caller lacks (`?sv=` is their state vector), the server's own state vector, and
 *  the caller's role. */
export const GET: RequestHandler = (event) => {
	const role = access(need(event, 'read'), event.params.id);
	const sv = event.url.searchParams.get('sv');
	let s;
	try {
		s = state(event.params.id, sv ? Uint8Array.fromBase64(sv) : undefined);
	} catch {
		error(400, 'Not a state vector');
	}
	return Response.json({ role, update: s.update.toBase64(), seq: s.seq, sv: s.sv.toBase64() });
};
