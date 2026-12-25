import { error } from '@sveltejs/kit';
import { access, need } from '#lib/server/access.ts';
import { info, state } from '#lib/server/docs.ts';
import type { RequestHandler } from './$types';

/** What the caller lacks (`?sv=` is their state vector), the server's own state vector, and
 *  the caller's role. `own`: it belongs to them alone, so nobody can have taken it from them. */
export const GET: RequestHandler = (event) => {
	const user = need(event, 'read');
	const role = access(user, event.params.id);
	const own = info(user, event.params.id)?.owner === user;
	const sv = event.url.searchParams.get('sv');
	let s;
	try {
		s = state(event.params.id, sv ? Uint8Array.fromBase64(sv) : undefined);
	} catch {
		error(400, 'Not a state vector');
	}
	return Response.json({ role, own, update: s.update.toBase64(), seq: s.seq, sv: s.sv.toBase64() });
};
