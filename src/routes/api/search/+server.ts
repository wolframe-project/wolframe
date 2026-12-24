import { hits } from '#lib/server/docs.ts';
import { entry, userIn } from '#lib/server/token.ts';
import type { RequestHandler } from './$types';

/** For Commonplace (see token.ts). The snippet is plain text, U+0001 and U+0002 around each hit. */
export const GET: RequestHandler = ({ url }) =>
	Response.json(
		hits(userIn(url), url.searchParams.get('q') ?? '')
			.slice(0, 20)
			.map((h) => ({ ...entry(h), snippet: h.snippet }))
	);
