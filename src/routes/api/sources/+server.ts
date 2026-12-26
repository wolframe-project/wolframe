import { error, json } from '@sveltejs/kit';
import { cached } from '#lib/server/http.ts';
import { look, TooOften } from '#lib/server/sources.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url, locals }) =>
	cached(async () => {
		try {
			return json(await look(locals.user.name, url.searchParams.get('q') ?? ''));
		} catch (e) {
			if (e instanceof TooOften) error(429, 'Too many searches. Try again in a minute.');
			throw e;
		}
	}, 3600);
