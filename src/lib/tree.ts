// The files of a document as the rows of a tree.
import type { FileEntry } from './project.ts';

export type Row = { path: string; name: string; depth: number; file?: FileEntry };

export const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
export const join = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);

/** Folders first, both by name. `empty`: folders without files, which only this tab knows. */
export function rows(files: FileEntry[], empty: string[], closed: ReadonlySet<string>): Row[] {
	const folders = new Set<string>();
	for (const path of [...files.map((f) => parentOf(f.path)), ...empty])
		for (let p = path; p; p = parentOf(p)) folders.add(p);
	const byName = (a: Row, b: Row) => a.name.localeCompare(b.name, undefined, { numeric: true });
	const row = (path: string, depth: number, file?: FileEntry): Row => ({
		path,
		name: nameOf(path),
		depth,
		file
	});
	const inside = (folder: string, depth: number): Row[] => [
		...[...folders]
			.filter((p) => parentOf(p) === folder)
			.map((p) => row(p, depth))
			.sort(byName)
			.flatMap((r) => [r, ...(closed.has(r.path) ? [] : inside(r.path, depth + 1))]),
		...files
			.filter((f) => parentOf(f.path) === folder)
			.map((f) => row(f.path, depth, f))
			.sort(byName)
	];
	return inside('', 0);
}

/** A name that isn't taken yet: "error (2).svg". */
export function free(path: string, taken: (path: string) => boolean): string {
	const [, stem, ext] = /^(.*?[^/])(\.[^./]*)?$/.exec(path)!;
	for (let n = 2; ; n++)
		if (!taken(`${stem} (${n})${ext ?? ''}`)) return `${stem} (${n})${ext ?? ''}`;
}

/** The path of a file as it is written in the file `from`, in quotes. */
export function quoted(path: string, from: string) {
	const folder = parentOf(from);
	const inside = !folder || path.startsWith(`${folder}/`);
	const to = inside ? path.slice(folder ? folder.length + 1 : 0) : `/${path}`;
	return `"${to.replace(/["\\]/g, '\\$&')}"`;
}
