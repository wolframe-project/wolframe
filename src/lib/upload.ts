// Files from this computer into the document.
import { api, attempt } from './api.ts';
import { choose } from './choice.svelte.ts';
import { addBlob, addText, cleanPath, replaceFile } from './project.ts';
import { free, join, nameOf, parentOf } from './tree.ts';
import type { Workspace } from './workspace.svelte.ts';
import { asText } from './zip.ts';

const isFolder = (ws: Workspace, path: string) =>
	ws.files.some((f) => f.path.startsWith(`${path}/`));
const fileAt = (ws: Workspace, path: string) => ws.files.find((f) => f.path === path);

async function read(f: File) {
	try {
		return new Uint8Array(await f.arrayBuffer());
	} catch {
		throw new Error(`${f.name} can’t be read. Folders can come as a ZIP.`);
	}
}
/** On the server; its hash. */
async function store(ws: Workspace, bytes: Uint8Array<ArrayBuffer>) {
	const { hash } = await api<{ hash: string }>('POST', `/api/doc/${ws.sync.id}/blob`, bytes);
	ws.uploads.set(hash, bytes);
	return hash;
}

/** Puts them into the folder `to`, and asks where a name is taken. `folder` also knows those that
 *  have no files yet. */
export async function upload(
	ws: Workspace,
	list: File[],
	to: string,
	folder = (path: string) => isFolder(ws, path)
) {
	const taken = (path: string) => !!fileAt(ws, path) || folder(path);
	const doc = ws.sync.doc;
	for (const f of list)
		await attempt(async () => {
			const bytes = await read(f);
			let path = cleanPath(join(to, f.name));
			if (!path) throw new Error(`${f.name} has a name that can’t be used`);
			let old = fileAt(ws, path);
			if (old || folder(path)) {
				const other = free(path, taken);
				const answer = await choose(
					to ? `${f.name} is already in ${to}` : `${f.name} is already there`,
					[
						{ value: 'both', label: 'Keep both' },
						...(old ? [{ value: 'replace', label: 'Replace' }] : [])
					],
					old
						? `Replacing it changes every place that uses it. Keeping both adds the new one as ${nameOf(other)}.`
						: `There is a folder of that name. The file can be added as ${nameOf(other)}.`
				);
				if (!answer) return;
				if (answer === 'both') [path, old] = [other, undefined];
			}
			const text = asText(path, bytes);
			if (text !== null) {
				if (old) replaceFile(doc, old.id, { text });
				else addText(doc, path, text);
				return;
			}
			const hash = await store(ws, bytes);
			if (old) replaceFile(doc, old.id, { blob: hash });
			else addBlob(doc, path, hash);
		});
}

/** A picture for the text in the file `beside`: into the folder for pictures if there is one. */
export async function addPicture(ws: Workspace, f: File, name: string, beside: string) {
	const folder = ['images', 'img'].find((p) => isFolder(ws, p)) ?? parentOf(beside);
	const hash = await store(ws, await read(f));
	if (ws.readOnly) throw new Error('The picture isn’t added, you can only read this document now');
	// (looked at only now: files may have come meanwhile)
	const wanted = cleanPath(join(folder, name)) ?? join(folder, 'picture.png');
	const taken = (path: string) => !!fileAt(ws, path) || isFolder(ws, path);
	const path = taken(wanted) ? free(wanted, taken) : wanted;
	return { id: addBlob(ws.sync.doc, path, hash), path };
}
