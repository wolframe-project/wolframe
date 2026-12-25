// How the documents page is laid out: the folders of each user, and of each team for everybody in
// it, and a picture of each document's first page. None of it decides who may open what.
import { TEAM } from './access.ts';
import { db, now } from './db.ts';
import { mayPut } from './teams.ts';

export type Folder = {
	id: string;
	name: string;
	parent: string | null;
	/** The team it belongs to; null: the user. */
	team: string | null;
};
type Row = { id: string; name: string; parent: string | null; user: string };

/** The user's own and those of their teams. */
export const folders = (user: string): Folder[] =>
	db
		.query<Row, { $user: string }>(
			`SELECT id, name, parent, user FROM folders WHERE user = $user
			 OR user IN (SELECT '${TEAM}' || team FROM team_members WHERE user = $user)
			 ORDER BY name COLLATE NOCASE`
		)
		.all({ $user: user })
		.map(({ user: owner, ...f }) => ({
			...f,
			team: owner.startsWith(TEAM) ? owner.slice(TEAM.length) : null
		}));
const get = (owner: string, id: string) =>
	db.query<Row, [string, string]>('SELECT * FROM folders WHERE user = ? AND id = ?').get(owner, id);
/** The folder, if this user may change it. */
function changeable(user: string, id: string): Row | null {
	const f = db.query<Row, [string]>('SELECT * FROM folders WHERE id = ?').get(id);
	return f && mayPut(user, f.user) ? f : null;
}

/** The new folder's id, or null if that isn't possible. `owner` can be a team. */
export function addFolder(
	user: string,
	name: string,
	parent: string | null,
	owner = user
): string | null {
	if (!mayPut(user, owner) || (parent !== null && !get(owner, parent))) return null;
	const id = crypto.randomUUID();
	db.run('INSERT INTO folders (id, user, name, parent) VALUES (?, ?, ?, ?)', [
		id,
		owner,
		name,
		parent
	]);
	return id;
}

/** False if that isn't possible, e.g. into a folder inside itself. */
export function changeFolder(
	user: string,
	id: string,
	{ name, parent }: { name?: string; parent?: string | null }
): boolean {
	const f = changeable(user, id);
	if (!f) return false;
	if (parent) {
		for (let up: string | null = parent; up;) {
			const next = get(f.user, up);
			if (!next || up === id) return false;
			up = next.parent;
		}
	}
	db.run('UPDATE folders SET name = ?, parent = ? WHERE id = ?', [
		name ?? f.name,
		parent === undefined ? f.parent : parent,
		id
	]);
	return true;
}

/** Only the folder goes: what is in it moves to where the folder was. */
export function removeFolder(user: string, id: string): boolean {
	const f = changeable(user, id);
	if (!f) return false;
	db.transaction(() => {
		db.run('UPDATE folders SET parent = ? WHERE parent = ?', [f.parent, id]);
		if (f.parent) db.run('UPDATE placed SET folder = ? WHERE folder = ?', [f.parent, id]);
		else db.run('DELETE FROM placed WHERE folder = ?', [id]);
		db.run('DELETE FROM folders WHERE id = ?', [id]);
	})();
	return true;
}

/** Puts a document into a folder of its owner's, null = the top. */
export function place(user: string, doc: string, folder: string | null): boolean {
	const owner = db
		.query<{ owner: string }, [string]>('SELECT owner FROM documents WHERE id = ?')
		.get(doc)?.owner;
	if (!owner || !mayPut(user, owner)) return false;
	if (folder === null) db.run('DELETE FROM placed WHERE doc = ?', [doc]);
	else if (!get(owner, folder)) return false;
	else
		db.run('INSERT OR REPLACE INTO placed (user, doc, folder) VALUES (?, ?, ?)', [
			owner,
			doc,
			folder
		]);
	return true;
}

/** WebP or PNG by its first bytes. SVG could run scripts, so it is never taken. */
function pictureType(b: Uint8Array): string | null {
	const head = Buffer.from(b.subarray(0, 12)).toString('latin1');
	if (head.startsWith('RIFF') && head.endsWith('WEBP')) return 'image/webp';
	return head.startsWith('\x89PNG\r\n') ? 'image/png' : null;
}
export function setPicture(doc: string, data: Uint8Array): boolean {
	const type = pictureType(data);
	if (type)
		db.run('INSERT OR REPLACE INTO pictures (doc, at, type, data) VALUES (?, ?, ?, ?)', [
			doc,
			now(),
			type,
			data
		]);
	return type !== null;
}
export const picture = (doc: string) =>
	db
		.query<{ type: string; data: Uint8Array }, [string]>(
			'SELECT type, data FROM pictures WHERE doc = ?'
		)
		.get(doc);
