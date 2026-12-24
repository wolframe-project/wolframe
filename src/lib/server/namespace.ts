// Each user has a namespace for their packages, made from their name: `@markus/sheet:1.0.0`. It is
// given once and kept, or imports would break.
import { db } from './db.ts';

/** `@preview` is Typst Universe, `@local` the packages on one's own computer. */
const NOT_OURS = ['preview', 'local'];

/** Typst reads only names like these; what doesn't fit becomes a hyphen. */
const readable = (user: string) =>
	user
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, '-')
		.replace(/^[^a-z]+|-+$/g, '')
		.slice(0, 50) || 'user';

export function namespaceOf(user: string): string {
	const get = db.query<{ name: string }, [string]>('SELECT name FROM namespaces WHERE user = ?');
	const base = readable(user);
	for (let n = 1; ; n++) {
		const has = get.get(user);
		if (has) return has.name;
		const name = n === 1 ? base : `${base}-${n}`;
		if (!NOT_OURS.includes(name))
			db.run('INSERT OR IGNORE INTO namespaces (name, user) VALUES (?, ?)', [name, user]);
	}
}
