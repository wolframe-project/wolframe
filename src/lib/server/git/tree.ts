// The files of a document as Git has them, and back. What a document can't hold stays in the
// repository as it is; line ends, a BOM and modes stay as they are there.
import { readFile } from 'node:fs/promises';
import { cleanPath, plain } from '#lib/project.ts';
import { asText, isTextName } from '#lib/zip.ts';
import type { GitFile } from '#lib/git.ts';
import { blobPath } from '../db.ts';
import { filesOf, hasBlob } from '../docs.ts';
import { type Entry, oidOf, raw, read } from './objects.ts';
import type { Kept } from './store.ts';

/** As for uploads. */
const LARGEST = 50 * 2 ** 20;

/** A file with its contents: a text as documents have it, or the hash of a blob here. */
export type Item = Kept & { text?: string; blob?: string; size?: number };

/** Names with a dot in front stay out, in both directions: `.git` would be dangerous, and
 *  `.github/workflows` would let everybody who can write run things there. */
const dotted = (path: string) =>
	path.split('/').some((s) => s.startsWith('.') || /^git~\d/i.test(s));
export const committable = (path: string) => cleanPath(path) === path && !dotted(path);
/** Can a document hold it? */
export const holds = (e: Entry): e is Entry & { path: string } =>
	e.type === 'blob' &&
	/^100/.test(e.mode) &&
	e.size <= LARGEST &&
	e.path !== null &&
	committable(e.path);

type Style = Pick<Kept, 'crlf' | 'bom'>;
export const encode = (text: string, { crlf, bom }: Style) =>
	(bom ? '\uFEFF' : '') + (crlf ? text.replaceAll('\n', '\r\n') : text);
const keep = (style: Style, oid: string, own: string): Pick<Kept, 'crlf' | 'bom' | 'plain'> => ({
	...(style.crlf && { crlf: true }),
	...(style.bom && { bom: true }),
	...(own !== oid && { plain: own })
});
/** Without its contents, to be stored. */
export const kept = ({ path, oid, mode, id, crlf, bom, plain }: Item): Kept => ({
	...{ path, oid, mode, id },
	...(crlf && { crlf }),
	...(bom && { bom }),
	...(plain && { plain })
});
/** The same contents have the same, whatever their line ends are. */
export const same = (a: Kept, b: Kept) => (a.plain ?? a.oid) === (b.plain ?? b.oid);

/** Files of a commit with what is in the texts. `known`: files whose line ends are known already;
 *  of those the text is only read `whole`. */
export async function described(
	repo: string,
	entries: (Entry & { path: string })[],
	known: Kept[] = [],
	whole = true
): Promise<Item[]> {
	const old = new Map(known.map((k) => [k.oid, k]));
	const wanted = entries.filter((e) => isTextName(e.path) && (whole || !old.has(e.oid)));
	const bytes = await read(
		repo,
		wanted.map((e) => e.oid)
	);
	return entries.map(({ path, oid, mode, size }) => {
		const item: Item = { path, oid, mode, id: '', size };
		const b = isTextName(path) ? bytes.get(oid) : undefined;
		if (!b) {
			const k = old.get(oid);
			return k && isTextName(path) ? { ...item, ...kept({ ...k, path, mode, id: '' }) } : item;
		}
		const all = asText(path, b); // (without its BOM)
		if (all === null) return item;
		const text = plain(all);
		const lines = text.split('\n').length - 1;
		const crlf = all.split('\r\n').length - 1 > lines / 2;
		const bom = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf;
		return {
			...item,
			text,
			...keep({ crlf: crlf || undefined, bom: bom || undefined }, oid, oidOf(text))
		};
	});
}

/** The document at this moment. */
export type Live = { id: string; path: string; text?: string; blob?: string };
export const live = (doc: string): Live[] =>
	filesOf(doc).map(({ id, path, text, blob }) =>
		text
			? { id, path, text: text.toString() }
			: { id, path, blob: hasBlob(doc, blob!) ? blob : undefined }
	);

const oids = new Map<string, string>();
async function blobOid(hash: string): Promise<{ oid: string; size: number } | null> {
	const got = oids.get(hash)?.split(' ');
	if (got) return { oid: got[0], size: Number(got[1]) };
	const bytes = await readFile(blobPath(hash)).catch(() => null);
	if (!bytes) return null;
	const oid = oidOf(bytes);
	if (oids.size > 20_000) oids.clear();
	oids.set(hash, `${oid} ${bytes.length}`);
	return { oid, size: bytes.length };
}

/** Which file of the document is which of the last commit: by its id, or a new one under the name
 *  of one that is gone. */
export function pair<T extends { id: string; path: string }>(last: Kept[], now: T[]): Map<Kept, T> {
	const byId = new Map(now.map((f) => [f.id, f]));
	const out = new Map<Kept, T>();
	const used = new Set<T>();
	for (const k of last) {
		const f = k.id ? byId.get(k.id) : undefined;
		if (!f) continue;
		out.set(k, f);
		used.add(f);
	}
	const byPath = new Map(now.filter((f) => !used.has(f)).map((f) => [f.path, f]));
	for (const k of last) {
		const f = out.has(k) ? undefined : byPath.get(k.path);
		if (f) out.set(k, f);
	}
	return out;
}

/** The document's files as they would be committed. */
export async function items(files: Live[], last: Kept[]): Promise<Item[]> {
	const was = new Map([...pair(last, files)].map(([k, f]) => [f, k]));
	const out: Item[] = [];
	for (const f of files) {
		if (!committable(f.path)) continue;
		const k = was.get(f);
		const at = { path: f.path, id: f.id, mode: k?.mode ?? '100644' };
		if (f.text !== undefined) {
			const own = oidOf(f.text);
			const text = f.text;
			if (k && (k.plain ?? k.oid) === own) out.push({ ...kept(k), ...at, text });
			else {
				const oid = k?.crlf || k?.bom ? oidOf(encode(text, k)) : own;
				out.push({ ...at, oid, text, ...keep(k ?? {}, oid, own) });
			}
			continue;
		}
		const got = f.blob ? await blobOid(f.blob) : null;
		if (got) out.push({ ...at, ...got, blob: f.blob });
		// named, but not uploaded (yet): as it was
		else if (k) out.push({ ...kept(k), ...at });
	}
	return out;
}

/** What differs from the last commit. */
export function changes(last: Kept[], now: Item[]): GitFile[] {
	const pairs = pair(last, now);
	const old = new Map([...pairs].map(([k, f]) => [f, k]));
	const out: GitFile[] = [];
	for (const f of now) {
		const k = old.get(f);
		if (!k) out.push({ path: f.path, kind: 'new' });
		else if (k.path !== f.path) out.push({ path: f.path, kind: 'renamed', was: k.path });
		else if (!same(k, f))
			out.push({ path: f.path, kind: f.text === undefined ? 'replaced' : 'changed' });
	}
	for (const k of last) if (!pairs.has(k)) out.push({ path: k.path, kind: 'deleted' });
	return out.sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** The part of a commit that lies in this folder ('' = all of it), with paths from there. */
export function within(entries: Entry[], folder: string | null): (Entry & { path: string })[] {
	if (folder === null) return [];
	const top = folder && `${folder}/`;
	return entries.flatMap((e) => {
		if (!e.path?.startsWith(top)) return [];
		const in_ = { ...e, path: e.path.slice(top.length) };
		return holds(in_) ? [in_] : [];
	});
}

export type Moved = { from: string | null; to: string | null; files: Kept[] };
/** The files of a commit made from another one: the documents' folders `from` there are `to` now, with
 *  these files (`to` null: gone). All others stay, and so does what a document can't hold, unless a
 *  file of a document has its name. */
export function composed(entries: Entry[], docs: Moved[]) {
	const folders = new Map(
		docs.flatMap((d) => (d.from === null ? [] : [[raw(d.from), d] as const]))
	);
	const whole = folders.get('');
	const mine = docs.flatMap((d) =>
		d.to === null
			? []
			: d.files.map((f) => ({
					raw: raw(d.to ? `${d.to}/${f.path}` : f.path),
					mode: f.mode,
					oid: f.oid
				}))
	);
	const names = new Set(mine.map((f) => f.raw));
	const above = (path: string) => {
		const steps = path.split('/');
		return steps.slice(1).map((_, i) => steps.slice(0, i + 1).join('/'));
	};
	const dirs = new Set(mine.flatMap((f) => above(f.raw)));
	const rest = entries.flatMap(({ raw: at, path, mode, oid, type, size }) => {
		const slash = at.indexOf('/');
		const d = whole ?? (slash < 0 ? undefined : folders.get(at.slice(0, slash)));
		let to = at;
		if (d) {
			const own = whole ? at : at.slice(slash + 1);
			const p = path === null ? null : whole ? path : path.slice(path.indexOf('/') + 1);
			if (d.to === null || holds({ raw: own, path: p, mode, oid, type, size })) return [];
			to = d.to ? `${raw(d.to)}/${own}` : own;
		}
		if (names.has(to) || dirs.has(to) || above(to).some((p) => names.has(p))) return [];
		return [{ raw: to, mode, oid }];
	});
	return [...rest, ...mine];
}

/** The folder of a document with this title. */
export function folderName(title: string): string {
	const s = title
		.normalize('NFC')
		.replace(/[\\/:*?"<>|\p{Cc}]+/gu, '-')
		.slice(0, 100)
		.replace(/^[\s.]+|[\s.]+$/g, '');
	return s && !/^git~\d/i.test(s) ? s : 'Untitled';
}
/** The same with a number if it is taken (small and capital letters are one to some systems). */
export function freeFolder(title: string, taken: Set<string>): string {
	const name = folderName(title);
	let is = name;
	for (let n = 2; taken.has(is.toLowerCase()); n++) is = `${name} (${n})`;
	taken.add(is.toLowerCase());
	return is;
}
/** Is it still the right one for this title? */
export const fits = (folder: string, title: string) => {
	const name = folderName(title);
	return (
		folder === name ||
		(folder.startsWith(`${name} (`) && /^ \(\d+\)$/.test(folder.slice(name.length)))
	);
};
