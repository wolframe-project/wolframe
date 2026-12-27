// Which documents are connected with which repository, and what lies on the disk for it. Knows nothing
// about documents, so that `docs.ts` and `teams.ts` can say when one is gone.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { db } from '../db.ts';
import { GIT_DIR } from './run.ts';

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
export type Place = {
	repo: string;
	doc: string;
	/** Its folder in `head`, '' = the top. Null: not committed yet. */
	folder: string | null;
	/** Its folder in the last commit that both sides have. */
	there: string | null;
	files: Kept[];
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

type Row = Omit<Place, 'files'> & { files: string };
export const places = (repo: string): Place[] =>
	db
		.query<Row, [string]>('SELECT repo, doc, folder, there, files FROM repo_docs WHERE repo = ?')
		.all(repo)
		.map((r) => ({ ...r, files: JSON.parse(r.files) }));
export function setPlace(p: Place) {
	db.run(
		`INSERT INTO repo_docs (repo, doc, folder, there, files) VALUES (?, ?, ?, ?, ?)
		 ON CONFLICT (repo, doc) DO UPDATE SET folder = excluded.folder, there = excluded.there,
		 files = excluded.files`,
		[p.repo, p.doc, p.folder, p.there, JSON.stringify(p.files)]
	);
}
export const dropPlace = (repo: string, doc: string) =>
	db.run('DELETE FROM repo_docs WHERE repo = ? AND doc = ?', [repo, doc]);
/** Forgets what was committed: the copy here is lost, or was never there. */
export function startOver(id: string) {
	db.run('DELETE FROM repo_docs WHERE repo = ?', [id]);
	setRepo(id, { head: null, remote: null, looked: null });
}

/** Where its key and its copy lie. */
export function dirOf(id: string) {
	if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Not a repository');
	return join(GIT_DIR, id);
}
/** Disconnects it. The key goes, and what wasn't pushed. */
export function removeRepo(id: string) {
	db.transaction(() => {
		db.run('DELETE FROM repo_docs WHERE repo = ?', [id]);
		db.run('DELETE FROM repos WHERE id = ?', [id]);
	})();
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
