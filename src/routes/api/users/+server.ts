import { db } from '#lib/server/db.ts';
import type { RequestHandler } from './$types';

/** Everybody who has been here, to suggest their names when sharing. */
export const GET: RequestHandler = () =>
	Response.json(db.query('SELECT name, display FROM users ORDER BY name').all(), {
		headers: { 'cache-control': 'no-store' }
	});
