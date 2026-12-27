// Which documents are connected with which repository, and what lies on the disk for it. Knows nothing
// about documents, so that `docs.ts` and `teams.ts` can say when one is gone.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { db } from '../db.ts';
import { GIT_DIR, stopIn } from './run.ts';

export type Repo = {
	id: string;
	/** A user or `team:<id>`: with all their documents. Null for a single document's. */
	owner: string | null;
	doc: string | null;
	/** As `written()` in `address.ts`. */
	url: string;
	web: string | null;
	/** Null until the connection was tested. */
	branch: string | null;
	host_key: string | null;
	/** The host's key was compared by somebody, or is one we know. */
	host_ok: 0 | 1;
	public_key: string;
	/** The last commit here, and the last one seen there. */
	head: string | null;
	remote: string | null;
	/** When it was last seen. */
	looked: string | null;
	by: string;
	at: string;
};
/** One file as it was last committed. */
export type Kept = {
	path: string;
	/** What Git calls its bytes. */
	oid: string;
	mode: string;
	/** The file in the document; '' = there is none any more. */
	id: string;
	/** Of a text whose bytes aren't those of the text in the document: line ends or a BOM. */
	crlf?: true;
	bom?: true;
	/** What Git would call the text as it is in the document, where that is something else. */
	plain?: string;
};
/** A document in a commit. */
export type Place = {
	doc: string;
	/** Its folder, '' = the top. */
	folder: string;
	files: Kept[];
	/** Files of the document that stay out as long as they are called that: what has their name in the repository now is
	 *  something that a document can't hold. */
	out?: { id: string; path: string }[];
};

const COLUMNS =
	'id, owner, doc, url, web, branch, host_key, host_ok, public_key, head, remote, looked, by, at';
const one = (where: string, v: string) =>
	db.query<Repo, [string]>(`SELECT ${COLUMNS} FROM repos WHERE ${where}`).get(v);
export const repoById = (id: string) => one('id = ?', id);
/** The one of this document alone. */
export const ownRepo = (doc: string) => one('doc = ?', doc);
/** The one with all documents of a user or a team. */
export const sharedRepo = (owner: string) => one('owner = ?', owner);

export function addRepo(r: Repo) {
	db.run(
		`INSERT INTO repos (${COLUMNS}) VALUES (${COLUMNS.replace(/\w+/g, '?')})`,
		COLUMNS.split(', ').map((c) => r[c as keyof Repo]) as never
	);
}
export function setRepo(id: string, to: Partial<Omit<Repo, 'id'>>) {
	const keys = Object.keys(to) as (keyof typeof to)[];
	db.run(`UPDATE repos SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [
		...keys.map((k) => to[k] ?? null),
		id
	]);
}

/** What this commit has of each document. Null: that isn't known (any more). */
export function placesAt(repo: string, commit: string | null): Place[] | null {
	const row =
		commit &&
		db
			.query<{ places: string }, [string, string]>(
				'SELECT places FROM repo_points WHERE repo = ? AND id = ?'
			)
			.get(repo, commit);
	return row ? JSON.parse(row.places) : null;
}
/** So many commits that weren't pushed are known; the oldest one always, it is where both sides meet. */
const POINTS = 100;
export function setPoint(repo: string, commit: string, places: Place[]) {
	db.run(
		`INSERT INTO repo_points (repo, id, n, places)
		 VALUES (?1, ?2, (SELECT coalesce(max(n), 0) + 1 FROM repo_points WHERE repo = ?1), ?3)
		 ON CONFLICT (repo, id) DO UPDATE SET places = excluded.places`,
		[repo, commit, JSON.stringify(places)]
	);
	db.run(
		`DELETE FROM repo_points WHERE repo = ?1
		 AND n > (SELECT min(n) FROM repo_points WHERE repo = ?1)
		 AND n <= (SELECT max(n) FROM repo_points WHERE repo = ?1) - ?2`,
		[repo, POINTS]
	);
}
/** Both sides have this commit now: older ones aren't needed any more. */
export const dropBefore = (repo: string, commit: string) =>
	db.run(
		`DELETE FROM repo_points WHERE repo = ?1
		 AND n < (SELECT n FROM repo_points WHERE repo = ?1 AND id = ?2)`,
		[repo, commit]
	);
/** Forgets what was committed: the copy here is lost, or was never there. */
export function startOver(id: string) {
	db.run('DELETE FROM repo_points WHERE repo = ?', [id]);
	setRepo(id, { head: null, remote: null, looked: null });
}

/** Where its key and its copy lie. */
export function dirOf(id: string) {
	if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Not a repository');
	return join(GIT_DIR, id);
}
/** Disconnects it. The key goes, and what wasn't pushed; what is running for it ends. */
export function removeRepo(id: string) {
	db.transaction(() => {
		db.run('DELETE FROM repo_points WHERE repo = ?', [id]);
		db.run('DELETE FROM repos WHERE id = ?', [id]);
	})();
	stopIn(dirOf(id));
	rmSync(dirOf(id), { recursive: true, force: true });
}
/** The document is gone for good. Its folder in a repository with others goes with the next commit. */
export function documentGone(doc: string) {
	const r = ownRepo(doc);
	if (r) removeRepo(r.id);
}
export function ownerGone(owner: string) {
	const r = sharedRepo(owner);
	if (r) removeRepo(r.id);
}
