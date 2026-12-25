// Who is asking, and what they may do with a document. Authelia in front of the app does the
// signing in; the proxy hands on the name and proves itself with PROXY_SECRET.
import { timingSafeEqual } from 'node:crypto';
import { error } from '@sveltejs/kit';
import { db } from './db.ts';

export type User = {
	name: string;
	display: string;
	/** In the group `ADMIN_GROUP`: may use the archive (`admin.ts`), and nothing more. */
	admin?: true;
};
export type Role = 'owner' | 'write' | 'read';

/** Something that is not possible; the message is for the user. */
export class Refused extends Error {}

/** `documents.owner` is a user's name, or this and the id of a team (`teams.ts`). */
export const TEAM = 'team:';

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

/** Authelia's groups, separated by commas. The proxy always sets them itself. */
function isAdmin(req: Request) {
	const group = process.env.ADMIN_GROUP?.trim();
	const groups = utf8(req.headers.get('remote-groups') ?? '').split(',');
	return !!group && groups.some((g) => g.trim() === group);
}

export function userOf(req: Request): User | null {
	const name = req.headers.get('remote-user');
	if (name && !name.startsWith(TEAM) && fromProxy(req)) {
		const display = req.headers.get('remote-name');
		return {
			name: utf8(name),
			display: display ? utf8(display) : utf8(name),
			...(isAdmin(req) && { admin: true })
		};
	}
	// asked for by name: a server started without NODE_ENV is no development server
	const dev = process.env.NODE_ENV === 'development' && process.env.DEV_USER;
	return dev ? { name: dev, display: dev, ...(process.env.ADMIN_GROUP && { admin: true }) } : null;
}

/** The highest role of `$user` on a document `d`, as a number: 3 owner, 2 write, 1 read, 0 none.
 *  They have it as its owner, because it is shared with them, or in the team that owns it, whose
 *  admins count as owners. For `access()` and the list of documents, so they can't disagree. */
export const RANK_IN_SQL = `max(
	coalesce((SELECT CASE role WHEN 'write' THEN 2 ELSE 1 END FROM members
		WHERE doc = d.id AND user = $user), 0),
	CASE WHEN d.owner = $user THEN 3 ELSE 0 END,
	coalesce((SELECT CASE role WHEN 'admin' THEN 3 WHEN 'write' THEN 2 ELSE 1 END FROM team_members
		WHERE user = $user AND d.owner = '${TEAM}' || team), 0)
)`;
const ROLES: (Role | null)[] = [null, 'read', 'write', 'owner'];

/** The one place that decides who may do what with a document. In the trash it is there for nobody
 *  but its owner; only what imports it as a package goes on for the others too (`trash`). */
export function access(user: string, doc: string, trash = false): Role | null {
	const d = db
		.query<{ rank: number; deleted: string | null }, { $user: string; $doc: string }>(
			`SELECT ${RANK_IN_SQL} rank, d.deleted FROM documents d WHERE d.id = $doc`
		)
		.get({ $user: user, $doc: doc });
	if (!d) return null;
	const role = ROLES[d.rank];
	return d.deleted && !trash && role !== 'owner' ? null : role;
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
