import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { userOf } from '#lib/server/access.ts';
import { backup, cleanBlobs, db, now } from '#lib/server/db.ts';

const HOUR = 3_600_000;

export const init: ServerInit = () => {
	if (!process.env.PROXY_SECRET && process.env.NODE_ENV !== 'development') {
		console.error('PROXY_SECRET is not set: nobody could be told apart. See README.md.');
		process.exit(1);
	}
	let last = '';
	setInterval(() => {
		const day = now().slice(0, 10);
		if (day === last || new Date().getHours() < 3) return;
		try {
			backup();
			cleanBlobs();
			last = day;
		} catch (e) {
			console.error('backup failed, trying again in an hour', e); // e.g. the disk is full
		}
	}, HOUR);
};

const seen = new Map<string, number>();

export const handle: Handle = ({ event, resolve }) => {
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
