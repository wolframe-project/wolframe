// Teams, who is in them, and with whom a single document is shared. What a role allows is decided in
// `access.ts`. Every function here throws `Refused` if the user may not do it.
import { isName } from '#lib/package.ts';
import { access, Refused, TEAM } from './access.ts';
import { db, now } from './db.ts';
import { setOwner } from './docs.ts';
import { ownerGone } from './git/store.ts';
import { claim, namespaceOf } from './namespace.ts';

export type TeamRole = 'admin' | 'write' | 'read';
export type Team = { id: string; name: string; ns: string; role: TeamRole };
/** `known`: they have been here. */
export type Person<R> = { user: string; display: string; known: boolean; role: R };

export const teamKey = (id: string) => TEAM + id;
const teamId = (owner: string) => (owner.startsWith(TEAM) ? owner.slice(TEAM.length) : null);

const roleIn = (user: string, id: string) =>
	db
		.query<{ role: TeamRole }, [string, string]>(
			'SELECT role FROM team_members WHERE team = ? AND user = ?'
		)
		.get(id, user)?.role ?? null;
const nameOf = (id: string) =>
	db.query<{ name: string }, [string]>('SELECT name FROM teams WHERE id = ?').get(id)?.name;

/** May this user make documents and folders that belong to `owner` (a user, or a team's key)? */
export function mayPut(user: string, owner: string): boolean {
	if (owner === user) return true;
	const id = teamId(owner);
	return !!id && ['admin', 'write'].includes(roleIn(user, id) ?? '');
}

/** Is what belongs to `owner` this user's to decide about: is it them, or a team they are admin of? */
export function decides(user: string, owner: string): boolean {
	const id = teamId(owner);
	return id ? roleIn(user, id) === 'admin' : owner === user;
}

/** The teams the user is in. */
export const teams = (user: string): Team[] =>
	db
		.query<Omit<Team, 'ns'>, [string]>(
			`SELECT t.id, t.name, m.role FROM teams t JOIN team_members m ON m.team = t.id
			 WHERE m.user = ? ORDER BY t.name COLLATE NOCASE, t.created`
		)
		.all(user)
		.map((t) => ({ ...t, ns: namespaceOf(teamKey(t.id)) }));

const PEOPLE = `SELECT m.user, coalesce(u.display, m.user) display, u.name IS NOT NULL known, m.role`;
const said = <R>(p: Person<R>) => ({ ...p, known: !!p.known });

/** One of them with everybody in it; null for whoever isn't, as for one that doesn't exist. */
export function team(user: string, id: string) {
	const t = teams(user).find((t) => t.id === id);
	if (!t) return null;
	const people = db
		.query<Person<TeamRole>, [string]>(
			`${PEOPLE} FROM team_members m LEFT JOIN users u ON u.name = m.user WHERE m.team = ?
			 ORDER BY CASE m.role WHEN 'admin' THEN 0 WHEN 'write' THEN 1 ELSE 2 END, m.rowid`
		)
		.all(id)
		.map(said);
	return { ...t, people };
}

function admin(user: string, id: string) {
	const role = roleIn(user, id);
	if (role !== 'admin') throw new Refused('Only admins of the team can do that.');
}
/** A name as Authelia gives it. */
function person(name: string): string {
	const user = name.trim();
	if (!user || user.length > 200 || user.startsWith(TEAM) || /\p{Cc}/u.test(user))
		throw new Refused('That is not a user name.');
	return user;
}
/** Runs it, and takes it back if no admin is left. */
const keepAdmin = (id: string, fn: () => void) =>
	db.transaction(() => {
		const hadKnown = !!db
			.query(
				`SELECT 1 FROM team_members m JOIN users u ON u.name = m.user
				 WHERE m.team = ? AND m.role = 'admin'`
			)
			.get(id);
		fn();
		const admins = db
			.query<{ known: number }, [string]>(
				`SELECT u.name IS NOT NULL known FROM team_members m LEFT JOIN users u ON u.name = m.user
				 WHERE m.team = ? AND m.role = 'admin'`
			)
			.all(id);
		if (!admins.length)
			throw new Refused(`${nameOf(id)} needs an admin. Make somebody else one first.`);
		// a name with a typo would leave nobody
		if (hadKnown && !admins.some((a) => a.known))
			throw new Refused(`${nameOf(id)} needs an admin who has signed in before.`);
	})();

/** `ns` is what its packages are called by: `@physics-lab/…`. */
export function createTeam(user: string, name: string, ns: string): string {
	if (!isName(ns)) throw new Refused('Only small letters, digits, - and _, starting with a letter');
	const id = crypto.randomUUID();
	db.transaction(() => {
		if (!claim(ns, teamKey(id))) throw new Refused(`@${ns} is taken. Choose another name.`);
		db.run('INSERT INTO teams (id, name, created) VALUES (?, ?, ?)', [id, name, now()]);
		db.run("INSERT INTO team_members (team, user, role) VALUES (?, ?, 'admin')", [id, user]);
	})();
	return id;
}
export function renameTeam(user: string, id: string, name: string) {
	admin(user, id);
	db.run('UPDATE teams SET name = ? WHERE id = ?', [name, id]);
}
/** Its packages stay, and so does their name. */
export function deleteTeam(user: string, id: string) {
	admin(user, id);
	db.transaction(() => {
		const { n, trashed } = db
			.query<{ n: number; trashed: number }, [string]>(
				'SELECT count(*) n, count(deleted) trashed FROM documents WHERE owner = ?'
			)
			.get(teamKey(id))!;
		if (n)
			throw new Refused(
				`${nameOf(id)} still has ${n} document${n === 1 ? '' : 's'}${trashed ? `, ${trashed} of them in the trash` : ''}.`
			);
		db.run('DELETE FROM folders WHERE user = ?', [teamKey(id)]);
		db.run('DELETE FROM team_members WHERE team = ?', [id]);
		db.run('DELETE FROM package_teams WHERE team = ?', [id]);
		db.run('DELETE FROM teams WHERE id = ?', [id]);
	})();
	ownerGone(teamKey(id));
}
/** Adds somebody, or changes their role. */
export function setTeamMember(user: string, id: string, name: string, role: TeamRole) {
	admin(user, id);
	keepAdmin(id, () =>
		db.run(
			`INSERT INTO team_members (team, user, role) VALUES (?, ?, ?)
			 ON CONFLICT (team, user) DO UPDATE SET role = excluded.role`,
			[id, person(name), role]
		)
	);
}
/** Everybody can take themself out. */
export function removeTeamMember(user: string, id: string, name: string) {
	if (user !== name || !roleIn(user, id)) admin(user, id);
	keepAdmin(id, () => db.run('DELETE FROM team_members WHERE team = ? AND user = ?', [id, name]));
}

// ---- one document ----

export type People = {
	/** The team that owns it, and how many are in it. */
	team: { id: string; name: string; people: number } | null;
	/** Its owner first, unless that is a team. */
	people: Person<'owner' | 'write' | 'read'>[];
};
export function people(doc: string): People {
	const { owner } = db
		.query<{ owner: string }, [string]>('SELECT owner FROM documents WHERE id = ?')
		.get(doc)!;
	const id = teamId(owner);
	const all = db
		.query<Person<'owner' | 'write' | 'read'>, { $doc: string }>(
			`${PEOPLE} FROM (
				SELECT owner user, 'owner' role, 0 n FROM documents WHERE id = $doc
				UNION ALL SELECT user, role, rowid FROM members WHERE doc = $doc
			) m LEFT JOIN users u ON u.name = m.user ORDER BY m.n`
		)
		.all({ $doc: doc })
		.map(said);
	if (!id) return { team: null, people: all };
	const { n } = db
		.query<{ n: number }, [string]>('SELECT count(*) n FROM team_members WHERE team = ?')
		.get(id)!;
	return { team: { id, name: nameOf(id)!, people: n }, people: all.slice(1) };
}

/** Shares the document with somebody, or changes their role. */
export function setMember(user: string, doc: string, name: string, role: 'write' | 'read') {
	if (access(user, doc) !== 'owner') throw new Refused('Only its owner can share it.');
	const who = person(name);
	if (db.query('SELECT 1 FROM documents WHERE id = ? AND owner = ?').get(doc, who))
		throw new Refused('The document is theirs already.');
	db.run(
		`INSERT INTO members (doc, user, role) VALUES (?, ?, ?)
		 ON CONFLICT (doc, user) DO UPDATE SET role = excluded.role`,
		[doc, who, role]
	);
}
export const removeMember = (doc: string, name: string) =>
	db.run('DELETE FROM members WHERE doc = ? AND user = ?', [doc, name]);

/** Gives the document to a team the user can write in, or takes it out for the user themself. */
export function moveTo(user: string, doc: string, owner: string) {
	if (access(user, doc) !== 'owner') throw new Refused('Only admins of the team can take it out.');
	if (!mayPut(user, owner)) throw new Refused('You can’t put documents there.');
	const held = db
		.query<{ name: string }, [string]>('SELECT name FROM packages WHERE doc = ?')
		.get(doc);
	if (held)
		throw new Refused(
			`It is released as @${held.name}. Documents that import it wouldn’t find it under another name.`
		);
	setOwner(doc, owner);
}
