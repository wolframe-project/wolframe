// How the documents page is laid out: every user's own folders, also for documents shared with
// them, and a picture of each document's first page. Neither decides who may open what.
import { db, now } from './db.ts';

export type Folder = { id: string; name: string; parent: string | null };

export const folders = (user: string) =>
	db
		.query<Folder, [string]>(
			'SELECT id, name, parent FROM folders WHERE user = ? ORDER BY name COLLATE NOCASE'
		)
		.all(user);
const get = (user: string, id: string) =>
	db
		.query<Folder, [string, string]>(
			'SELECT id, name, parent FROM folders WHERE user = ? AND id = ?'
		)
		.get(user, id);

/** The new folder's id, or null if `parent` isn't a folder of the user's. */
export function addFolder(user: string, name: string, parent: string | null): string | null {
	if (parent !== null && !get(user, parent)) return null;
	const id = crypto.randomUUID();
	db.run('INSERT INTO folders (id, user, name, parent) VALUES (?, ?, ?, ?)', [
		id,
		user,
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
	const f = get(user, id);
	if (!f) return false;
	if (parent) {
		for (let up: string | null = parent; up;) {
			const next = get(user, up);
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
	const f = get(user, id);
	if (!f) return false;
	db.transaction(() => {
		db.run('UPDATE folders SET parent = ? WHERE parent = ?', [f.parent, id]);
		if (f.parent) db.run('UPDATE placed SET folder = ? WHERE folder = ?', [f.parent, id]);
		else db.run('DELETE FROM placed WHERE folder = ?', [id]);
		db.run('DELETE FROM folders WHERE id = ?', [id]);
	})();
	return true;
}

/** Puts a document into a folder of the user's, null = the top. */
export function place(user: string, doc: string, folder: string | null): boolean {
	if (folder === null) db.run('DELETE FROM placed WHERE user = ? AND doc = ?', [user, doc]);
	else if (!get(user, folder)) return false;
	else
		db.run('INSERT OR REPLACE INTO placed (user, doc, folder) VALUES (?, ?, ?)', [
			user,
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
