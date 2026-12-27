import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { userOf } from '#lib/server/access.ts';
import { backup, cleanBlobs, db, now } from '#lib/server/db.ts';
import { catchUpManifests, catchUpSearch, flushSearch, purge } from '#lib/server/docs.ts';
import { closeStreams } from '#lib/server/events.ts';
import { expire } from '#lib/server/feedback.ts';
import { tidyRepos } from '#lib/server/git/repo.ts';
import { daysKept, forgetOld } from '#lib/server/history.ts';
import { catchUpUses } from '#lib/server/own.ts';
import { tokenRoute } from '#lib/server/token.ts';

const HOUR = 3_600_000;

export const init: ServerInit = async () => {
	if (!process.env.PROXY_SECRET && process.env.NODE_ENV !== 'development') {
		console.error('PROXY_SECRET is not set: nobody could be told apart. See README.md.');
		process.exit(1);
	}
	const days = daysKept(); // a mistake in the setting is said now, not at night
	catchUpManifests();
	await catchUpUses();
	catchUpSearch();
	for (const signal of ['SIGTERM', 'SIGINT'] as const)
		process.on(signal, () => {
			closeStreams();
			flushSearch();
		});
	let last = '';
	setInterval(() => {
		const day = now().slice(0, 10);
		if (day === last || new Date().getHours() < 3) return;
		try {
			backup();
			purge();
			if (days) forgetOld(days); // (after the backup)
			expire();
			cleanBlobs();
			void tidyRepos();
			last = day;
		} catch (e) {
			console.error('backup failed, trying again in an hour', e); // e.g. the disk is full
		}
	}, HOUR).unref();
};

const seen = new Map<string, number>();

export const handle: Handle = ({ event, resolve }) => {
	// every request that changes something comes from our own pages
	const site = event.request.headers.get('sec-fetch-site');
	if (!['GET', 'HEAD'].includes(event.request.method) && site && site !== 'same-origin')
		return new Response('Forbidden', { status: 403 });
	const byToken = tokenRoute(event.route.id, event.request);
	if (byToken !== undefined) return byToken ?? resolve(event);
	const user = userOf(event.request);
	if (!user) return new Response('Unauthorized', { status: 401 });
	event.locals.user = user;
	if (Date.now() - (seen.get(user.name) ?? 0) > HOUR) {
		seen.set(user.name, Date.now());
		db.run(
			`INSERT INTO users (name, display, seen) VALUES (?, ?, ?)
			 ON CONFLICT (name) DO UPDATE SET display = excluded.display, seen = excluded.seen`,
			[user.name, user.display, now()]
		);
	}
	return resolve(event);
};
