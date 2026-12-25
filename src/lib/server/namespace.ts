// Each user has a namespace for their packages, made from their name: `@markus/sheet:1.0.0`, and each
// team one that was chosen. It is given once and kept, or imports would break.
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

/** Of a user, or of a team as `team:<id>`, which has one since it was made. */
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

/** Gives a new team the namespace it asks for; false if that isn't free. Also the names of people
 *  who have been here aren't, even if they have no packages yet. */
export function claim(name: string, owner: string): boolean {
	const people = db.query<{ name: string }, []>('SELECT name FROM users').all();
	if (NOT_OURS.includes(name) || people.some((p) => readable(p.name) === name)) return false;
	return (
		db.run('INSERT OR IGNORE INTO namespaces (name, user) VALUES (?, ?)', [name, owner]).changes > 0
	);
}
