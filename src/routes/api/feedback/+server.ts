import { error, json } from '@sveltejs/kit';
import { feedbackOn, MAX_REPORT, take } from '#lib/server/feedback.ts';
import { body } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	if (!feedbackOn()) error(404, 'Not found');
	return json({ id: take(locals.user.name, await body(request, MAX_REPORT)) });
};
