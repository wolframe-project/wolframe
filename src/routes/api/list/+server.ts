import { list } from '#lib/server/docs.ts';
import { entry, userIn } from '#lib/server/token.ts';
import type { RequestHandler } from './$types';

/** For Commonplace (see token.ts): what the user can open. */
export const GET: RequestHandler = ({ url }) =>
	Response.json(
		list(userIn(url))
			.filter((d) => !d.deleted)
			.map(entry)
	);
