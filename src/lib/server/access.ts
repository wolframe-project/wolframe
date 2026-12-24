// Who is asking, and what they may do with a document. Authelia in front of the app does the
// signing in; the proxy hands on the name and proves itself with PROXY_SECRET.
import { timingSafeEqual } from 'node:crypto';
import { error } from '@sveltejs/kit';
import { db } from './db.ts';

export type User = { name: string; display: string };
export type Role = 'owner' | 'write' | 'read';

/** Is this the secret? Never while none is set. */
export function same(sent: string | null | undefined, secret: string | undefined) {
	const [a, b] = [Buffer.from(sent ?? ''), Buffer.from(secret ?? '')];
	return b.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}
const fromProxy = (req: Request) =>
	same(req.headers.get('x-proxy-secret'), process.env.PROXY_SECRET);

/** Headers arrive as single bytes; the proxy sends UTF-8. */
function utf8(s: string) {
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(
			Uint8Array.from(s, (c) => {
				if (c.charCodeAt(0) > 255) throw new Error('decoded already');
				return c.charCodeAt(0);
			})
		);
	} catch {
		return s;
	}
}

export function userOf(req: Request): User | null {
	const name = req.headers.get('remote-user');
	if (name && fromProxy(req)) {
		const display = req.headers.get('remote-name');
		return { name: utf8(name), display: display ? utf8(display) : utf8(name) };
	}
	// asked for by name: a server started without NODE_ENV is no development server
	const dev = process.env.NODE_ENV === 'development' && process.env.DEV_USER;
	return dev ? { name: dev, display: dev } : null;
}

/** The one place that decides who may do what with a document. In the trash it is there for nobody
 *  but its owner; only what imports it as a package goes on for the others too (`trash`). */
export function access(user: string, doc: string, trash = false): Role | null {
	const d = db
		.query<{ owner: string; deleted: string | null }, [string]>(
			'SELECT owner, deleted FROM documents WHERE id = ?'
		)
		.get(doc);
	if (!d) return null;
	if (d.owner === user) return 'owner';
	if (d.deleted && !trash) return null;
	return (
		db
			.query<{ role: Role }, [string, string]>(
				'SELECT role FROM members WHERE doc = ? AND user = ?'
			)
			.get(doc, user)?.role ?? null
	);
}

const RANK: Record<Role, number> = { read: 1, write: 2, owner: 3 };

/** The user's name, if they have at least this role on the route's document. Without any the answer
 *  is the same as for a document that doesn't exist. */
export function need(
	event: { locals: { user: User }; params: Partial<Record<string, string>> },
	role: Role
): string {
	const { name } = event.locals.user;
	const has = access(name, event.params.id ?? '');
	if (!has) error(404, 'Not found');
	if (RANK[has] < RANK[role]) error(403, 'Not allowed');
	return name;
}
