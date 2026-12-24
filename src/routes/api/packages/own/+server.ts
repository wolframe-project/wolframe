import { ownPackages } from '#lib/server/own.ts';
import type { RequestHandler } from './$types';

/** All packages of our own that this user can import. */
export const GET: RequestHandler = ({ locals }) =>
	Response.json(ownPackages(locals.user.name), { headers: { 'cache-control': 'no-store' } });
