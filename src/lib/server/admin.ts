// The archive: whoever is in the group `ADMIN_GROUP` can list all documents and download them, for
// when somebody has left. The one exception to `access()`, which doesn't know them: they only read,
// and only here.
import { error } from '@sveltejs/kit';
import { TEAM, type User } from './access.ts';
import { db } from './db.ts';

/** For anybody else it isn't there. */
export function needAdmin(event: { locals: { user: User } }): string {
	if (!event.locals.user.admin) error(404, 'Not found');
	return event.locals.user.name;
}

export type Archived = {
	id: string;
	title: string;
	/** The user's name, or the team's key. */
	owner: string;
	ownerName: string;
	team: boolean;
	edited: string;
	deleted: string | null;
};
export const everything = (): Archived[] =>
	db
		.query<Archived, []>(
			`SELECT d.id, d.title, d.owner, coalesce(t.name, u.display, d.owner) ownerName, d.edited, d.deleted
			 FROM documents d LEFT JOIN teams t ON d.owner = '${TEAM}' || t.id
			 LEFT JOIN users u ON u.name = d.owner ORDER BY d.edited DESC`
		)
		.all()
		.map((d) => ({ ...d, team: d.owner.startsWith(TEAM) }));

/** Whose eyes to look with: the owner's, or those of an admin of the team. */
export const keeper = (id: string) =>
	db
		.query<{ name: string }, { $id: string }>(
			`SELECT coalesce(m.user, d.owner) name FROM documents d
			 LEFT JOIN team_members m ON d.owner = '${TEAM}' || m.team AND m.role = 'admin'
			 WHERE d.id = $id LIMIT 1`
		)
		.get({ $id: id })?.name;
