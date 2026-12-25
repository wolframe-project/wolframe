// Where the releases of a package may be used. The document that imports it decides, not who reads
// it: what belongs to the right owner compiles for everybody it is shared with.
import { Refused, TEAM } from './access.ts';
import { db } from './db.ts';

export type Reach = {
	/** In documents of the package's owner (always), and besides:
	 *  - `teams`: of the teams in `teams`, while the owner is in them
	 *  - `all-teams`: of every team the owner is in
	 *  - `members` (a team's package): that people in the team own
	 *  - `public`: of everybody */
	who: 'own' | 'teams' | 'all-teams' | 'members' | 'public';
	teams: string[];
};
export const OWN: Reach = { who: 'own', teams: [] };
const OF_USER: Reach['who'][] = ['own', 'teams', 'all-teams', 'public'];
const OF_TEAM: Reach['who'][] = ['own', 'members', 'public'];

const isIn = (user: string, owner: string) =>
	!!db
		.query('SELECT 1 FROM team_members WHERE user = ? AND team = ?')
		.get(user, owner.slice(TEAM.length));

/** Null before the first release. */
export function reachOf(name: string): Reach | null {
	const p = db
		.query<{ reach: Reach['who'] }, [string]>('SELECT reach FROM packages WHERE name = ?')
		.get(name);
	if (!p) return null;
	const teams = db
		.query<{ team: string }, [string]>(
			'SELECT team FROM package_teams WHERE name = ? ORDER BY rowid'
		)
		.all(name)
		.map((t) => t.team);
	return { who: p.reach, teams: p.reach === 'teams' ? teams : [] };
}

/** Without the teams that the owner has left. */
export const nowOf = (maker: string, reach: Reach | null): Reach | null =>
	reach && { ...reach, teams: reach.teams.filter((t) => isIn(maker, TEAM + t)) };

/** To whom the names in this package's namespace belong. */
export const makerOf = (name: string) =>
	db
		.query<{ user: string }, [string]>('SELECT user FROM namespaces WHERE name = ?')
		.get(name.split('/')[0])?.user ?? null;

/** Is that enough for a document of `owner` (a user, or a team's key)? */
export function reaches(maker: string | null, { who, teams }: Reach, owner: string): boolean {
	if (who === 'public' || maker === owner) return true;
	if (!maker) return false;
	if (owner.startsWith(TEAM)) {
		if (maker.startsWith(TEAM) || !isIn(maker, owner)) return false;
		return who === 'all-teams' || (who === 'teams' && teams.includes(owner.slice(TEAM.length)));
	}
	return who === 'members' && maker.startsWith(TEAM) && isIn(owner, maker);
}

/** Can the first be used wherever the second can? Of packages with the same owner. */
export function covers(a: Reach, b: Reach): boolean {
	if (a.who === 'public' || b.who === 'own' || a.who === b.who)
		return a.who !== 'teams' || b.who !== 'teams' || b.teams.every((t) => a.teams.includes(t));
	return a.who === 'all-teams' && b.who === 'teams';
}

/** Throws `Refused` if the owner of the package can't choose this. */
export function checkReach(maker: string, { who, teams }: Reach) {
	if (!(maker.startsWith(TEAM) ? OF_TEAM : OF_USER).includes(who))
		throw new Refused('That can’t be chosen for this package.');
	if (who === 'teams' && !(teams.length && teams.every((t) => isIn(maker, TEAM + t))))
		throw new Refused('Choose at least one of your teams.');
}
export const saveReach = (name: string, { who, teams }: Reach) =>
	db.transaction(() => {
		db.run('UPDATE packages SET reach = ? WHERE name = ?', [who, name]);
		db.run('DELETE FROM package_teams WHERE name = ?', [name]);
		if (who === 'teams')
			for (const t of new Set(teams))
				db.run('INSERT INTO package_teams (name, team) VALUES (?, ?)', [name, t]);
	})();

// ---- what documents use already, they keep ----

export const uses = (doc: string, name: string, version: string) =>
	!!db
		.query('SELECT 1 FROM uses WHERE doc = ? AND name = ? AND version = ?')
		.get(doc, name, version);
export const noteUse = (doc: string, name: string, version: string) =>
	// (open documents ask every few seconds)
	uses(doc, name, version) ||
	db.run('INSERT OR IGNORE INTO uses (doc, name, version) VALUES (?, ?, ?)', [doc, name, version]);
export const usersOf = (name: string) =>
	db
		.query<{ doc: string; version: string; owner: string }, [string]>(
			`SELECT u.doc, u.version, d.owner FROM uses u JOIN documents d ON d.id = u.doc
			 WHERE u.name = ? ORDER BY d.edited DESC`
		)
		.all(name);
