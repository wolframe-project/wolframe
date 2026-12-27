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
const tooLarge = (text: string) => text.length > LARGEST / 4 && Buffer.byteLength(text) > LARGEST;

/** A file with its contents: a text as documents have it, or the hash of a blob here. */
export type Item = Kept & { text?: string; blob?: string; size?: number };

/** To a Mac's file system names with and without these are the same, so Git's servers may look at them
 *  without, too: `.git` with one of them in it would be refused for ever. */
const UNSEEN = /[\u200b-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g;

/** Names with a dot in front stay out, in both directions: `.git` would be dangerous, and
 *  `.github/workflows` would let everybody who can write run things there. */
const dotted = (path: string) =>
	path
		.replace(UNSEEN, '')
		.split('/')
		.some((s) => s.startsWith('.') || /^git~\d/i.test(s));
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
export function pair<K extends Kept, T extends { id: string; path: string }>(
	last: K[],
	now: T[]
): Map<K, T> {
	const byId = new Map(now.map((f) => [f.id, f]));
	const out = new Map<K, T>();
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

/** The document's files as they would be committed. `large` gets the paths of those that are too large. */
export async function items(files: Live[], last: Kept[], large: string[] = []): Promise<Item[]> {
	const was = new Map([...pair(last, files)].map(([k, f]) => [f, k]));
	const out: Item[] = [];
	for (const f of files) {
		if (!committable(f.path)) continue;
		const k = was.get(f);
		const at = { path: f.path, id: f.id, mode: k?.mode ?? '100644' };
		if (f.text !== undefined) {
			if (tooLarge(f.text)) {
				large.push(f.path);
				continue;
			}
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
		if (got && got.size > LARGEST) large.push(f.path);
		else if (got) out.push({ ...at, ...got, blob: f.blob });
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
export function within(entries: Entry[], folder: string | null | undefined) {
	const held: (Entry & { path: string })[] = [];
	/** What a document can't hold. */
	const others = new Set<string>();
	const top = folder && `${folder}/`;
	for (const e of folder === null || folder === undefined ? [] : entries) {
		if (!e.path?.startsWith(top!)) {
			if (!folder) others.add('?');
			continue;
		}
		const path = e.path.slice(top!.length);
		const in_: Entry = { ...e, path };
		if (holds(in_)) held.push(in_);
		else others.add(path);
	}
	return { held, others };
}

const lines = (text: string) => {
	const all = new Map<string, number>();
	for (const l of text.split('\n')) all.set(l, (all.get(l) ?? 0) + 1);
	return all;
};
/** How much of the longer one is in the other: 0 to 1. */
function alike(a: Map<string, number>, b: Map<string, number>) {
	let [both, x, y] = [0, 0, 0];
	for (const [l, n] of a) {
		x += n * (l.length + 1);
		both += Math.min(n, b.get(l) ?? 0) * (l.length + 1);
	}
	for (const [l, n] of b) y += n * (l.length + 1);
	return both / Math.max(x, y);
}
/** More pairs than this aren't compared line by line, only by their contents as a whole. */
const PAIRS = 2500;
/** Which file of the other side is which, where there are no ids: the one with the same path; else one
 *  that is new there and like it. If a whole folder has moved, its files go together. Only what can't
 *  be another one: a wrong guess would put somebody's change into the wrong file. */
export function followed<A extends Item, B extends Item>(before: A[], after: B[]): Map<A, B> {
	const byPath = new Map(after.map((f) => [f.path, f]));
	const out = new Map<A, B>();
	for (const a of before) {
		const b = byPath.get(a.path);
		if (!b) continue;
		out.set(a, b);
		byPath.delete(a.path);
	}
	const gone = before.filter((a) => !out.has(a));
	const fresh = [...byPath.values()];
	type Pair = { a: A; b: B; like: number; move: string; named: number };
	const all: Pair[] = [];
	const add = (a: A, b: B, like: number) => {
		const [x, y] = [a.path.split('/'), b.path.split('/')];
		const named = x.at(-1) === y.at(-1) ? 1 : 0;
		while (x.length && x.at(-1) === y.at(-1)) {
			x.pop();
			y.pop();
		}
		all.push({ a, b, like, named, move: named ? JSON.stringify([x, y]) : '' });
	};
	if (gone.length * fresh.length <= PAIRS) {
		const known = new Map([...gone, ...fresh].map((f) => [f, lines(f.text ?? '')]));
		for (const a of gone)
			for (const b of fresh) {
				const like = same(a, b)
					? 1
					: a.text && b.text
						? alike(known.get(a)!, known.get(b)!) * 0.99
						: 0;
				if (like >= 0.5) add(a, b, like);
			}
	} else {
		const byText = new Map<string, B[]>();
		for (const b of fresh) {
			const k = b.plain ?? b.oid;
			byText.set(k, [...(byText.get(k) ?? []), b]);
		}
		for (const a of gone) {
			const l = byText.get(a.plain ?? a.oid) ?? [];
			if (l.length <= 20) for (const b of l) add(a, b, 1);
		}
	}
	const moves = new Map<string, number>();
	for (const p of all) if (p.move) moves.set(p.move, (moves.get(p.move) ?? 0) + 1);
	const rank = (p: Pair) => {
		const n = moves.get(p.move) ?? 0;
		return [n > 1 ? n : 0, p.like, p.named];
	};
	const ranked = all.map((p) => ({ ...p, rank: rank(p) })).sort((p, q) => compare(q.rank, p.rank));
	for (let left = ranked, before = -1; left.length !== before;) {
		before = left.length;
		// the best for both, and no other as good
		const [bestA, bestB] = [new Map<A, (typeof left)[0][]>(), new Map<B, (typeof left)[0][]>()];
		for (const p of left) {
			for (const [m, k] of [
				[bestA, p.a],
				[bestB, p.b]
			] as [Map<unknown, typeof left>, unknown][]) {
				const l = m.get(k);
				if (!l) m.set(k, [p]);
				else if (!compare(l[0].rank, p.rank)) l.push(p);
			}
		}
		const used = new Set<Item>();
		for (const p of left)
			if (
				bestA.get(p.a)![0] === p &&
				bestB.get(p.b)![0] === p &&
				bestA.get(p.a)!.length === 1 &&
				bestB.get(p.b)!.length === 1
			) {
				out.set(p.a, p.b);
				used.add(p.a).add(p.b);
			}
		left = left.filter((p) => !used.has(p.a) && !used.has(p.b));
	}
	return out;
}
const compare = (a: number[], b: number[]) => {
	const i = a.findIndex((x, i) => x !== b[i]);
	return i < 0 ? 0 : a[i] - b[i];
};

export type Moved = { from: string | null; to: string | null; files: Kept[] };
/** The files of a commit made from another one: the documents' folders `from` there are `to` now, with
 *  these files (`to` null: gone). All others stay, and so does what a document can't hold, unless a
 *  file of a document has its name. */
export function composed(entries: Entry[], docs: Moved[]) {
	const tops = docs.flatMap((d) => (d.to === null ? [] : [d.to]));
	if (new Set(tops).size < tops.length) throw new Error('Two documents in one folder');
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
	const all = title
		.replace(UNSEEN, '')
		.toWellFormed()
		.normalize('NFC')
		.replace(/[\\/:*?"<>|\p{Cc}]+/gu, '-');
	// (whole characters; a file system takes 255 bytes)
	let s = '';
	for (const c of [...all].slice(0, 100)) if (Buffer.byteLength(s + c) <= 200) s += c;
	s = s.replace(/^[\s.]+|[\s.]+$/g, '');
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
