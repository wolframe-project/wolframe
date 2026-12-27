// Merges the files of one document: what it was when both sides were the same, what it is here, and
// what it is there. Where both have changed the same thing, somebody has to choose.
import { numbered } from '#lib/project.ts';
import type { Choice, GitFile, GitPlace } from '#lib/git.ts';
import { oidOf, putAll } from './objects.ts';
import { git } from './run.ts';
import { type Item, same } from './tree.ts';

export type Merged = {
	path: string;
	mode: string;
	/** From these. */
	ours?: Item;
	theirs?: Item;
	/** Which of them it is, or a text made of both. */
	is: 'ours' | 'theirs' | { text: string };
	/** Whose line ends. */
	style: Item;
	/** Both have changed it. */
	together?: true;
};
/** Without what only the caller knows. */
type Known = 'doc' | 'title' | 'who' | 'at';
export type Conflict = GitPlace extends infer P
	? P extends unknown
		? Omit<P, Known>
		: never
	: never;

export type Input = {
	/** The document: another one may have the same place. */
	doc: string;
	base: Item[];
	ours: Item[];
	theirs: Item[];
	/** Where a file of `base` is on either side, undefined = deleted. */
	oursOf: (base: Item) => Item | undefined;
	theirsOf: (base: Item) => Item | undefined;
	choices?: Record<string, Choice>;
};

type Piece = { text: string } | { ours: string; theirs: string };
const cut = (s: string) => s.match(/[^\n]*\n|[^\n]+$/g) ?? [];
/** A text in which both have changed something, in pieces: merged ones, and those to choose. */
export async function mergeText(
	repo: string,
	base: string,
	ours: string,
	theirs: string
): Promise<Piece[]> {
	// longer than anything in the texts that looks like a mark
	const runs = [base, ours, theirs].flatMap((t) => t.match(/^([<=>|])\1{6,}/gm) ?? []);
	const size = Math.max(7, ...runs.map((r) => r.length + 1));
	const all = [ours, base, theirs].map((text) => ({ oid: oidOf(text), bytes: () => text }));
	await putAll(repo, all);
	const { out } = await git(
		[
			...['merge-file', '-p', '--object-id', `--marker-size=${size}`],
			...['-L', 'ours', '-L', 'base', '-L', 'theirs'],
			...all.map((t) => t.oid)
		],
		{ repo, fine: (code) => code < 128 } // how many places there are
	);
	const pieces: Piece[] = [];
	let at: 'ours' | 'theirs' | null = null;
	for (const line of cut(out.toString())) {
		const mark = line.replace(/\n$/, '');
		if (!at && mark === `${'<'.repeat(size)} ours`) {
			pieces.push({ ours: '', theirs: '' });
			at = 'ours';
		} else if (at === 'ours' && mark === '='.repeat(size)) at = 'theirs';
		else if (at === 'theirs' && mark === `${'>'.repeat(size)} theirs`) at = null;
		else {
			let last = pieces.at(-1);
			if (at) (last as Record<string, string>)[at] += line;
			else {
				if (!last || !('text' in last)) pieces.push((last = { text: '' }));
				last.text += line;
			}
		}
	}
	return pieces;
}
const AROUND = 3;

/** Everything that can be merged is; `places` are those that need a choice, or had one. */
export async function merge(
	repo: string,
	{ doc, base, ours, theirs, oursOf, theirsOf, choices = {} }: Input
): Promise<{ files: Merged[]; places: Conflict[] }> {
	const files: Merged[] = [];
	const extra: Merged[] = []; // under another name if theirs is taken
	const places: Conflict[] = [];
	const key = (...of: unknown[]) => oidOf(JSON.stringify([doc, ...of]));
	const chosen = (k: string) => (Object.hasOwn(choices, k) ? choices[k] : null);

	/** Both have it, and it isn't the same. */
	async function both(o: Item, t: Item, b: Item | undefined, path: string, mode: string) {
		const to = { path, mode, ours: o, theirs: t };
		const style = b && b.oid !== t.oid ? t : o;
		const as = (is: Merged['is'], together?: true) =>
			files.push({ ...to, is, style, ...(together && { together }) });
		if (same(o, t) || (b && same(b, t))) return as('ours');
		if (b && same(b, o)) return as('theirs');
		if (!b && !o.text?.trim() && o.text !== undefined) return as('theirs');
		if (!b && !t.text?.trim() && t.text !== undefined) return as('ours');
		const texts = [o, t, ...(b ? [b] : [])].map((f) => f.text);
		// (Git takes something with a NUL in it for no text)
		if (texts.some((x) => x === undefined || x.includes('\0'))) {
			const k = key('file', o.path, o.oid, t.oid);
			const choice = chosen(k);
			places.push({
				...{ kind: 'file', key: k, path, choice, ours: o.blob ?? null, theirs: t.oid },
				...{ oursSize: o.size ?? o.text?.length ?? 0, theirsSize: t.size ?? 0 }
			});
			as(choice === 'theirs' ? 'theirs' : 'ours', true);
			if (choice === 'both') extra.push({ path, mode, theirs: t, is: 'theirs', style: t });
			return;
		}
		const [mine, hers] = [o.text!, t.text!];
		const pieces = await mergeText(repo, b?.text ?? '', mine, hers);
		// The same twice in one file: they are counted, also how many there are. If somebody changes one
		// of them, the choices for the others would otherwise slip to the next.
		const keys = pieces.map((p) => ('text' in p ? '' : key('text', o.path, p.ours, p.theirs)));
		const nth = (i: number) => {
			const same = keys.flatMap((k, j) => (k === keys[i] ? [j] : []));
			return same.length > 1 ? `${keys[i]}.${same.indexOf(i)}.${same.length}` : keys[i];
		};
		let [text, from] = ['', 0];
		for (const [i, p] of pieces.entries()) {
			if ('text' in p) {
				text += p.text;
				continue;
			}
			const k = nth(i);
			const choice = chosen(k);
			const [prev, next] = [pieces[i - 1], pieces[i + 1]].map((q) =>
				q && 'text' in q ? cut(q.text) : []
			);
			// (the piece is part of our text, after the one before it)
			const anchor = p.ours || next.slice(0, 1).join('');
			const found = mine.indexOf(anchor.replace(/\n$/, ''), from);
			const start = found < 0 ? from : found;
			from = start + p.ours.length;
			places.push({
				...{ kind: 'text', key: k, path, choice, ours: p.ours, theirs: p.theirs },
				line: mine.slice(0, start).split('\n').length,
				before: prev.slice(-AROUND).join(''),
				after: next.slice(0, AROUND).join('')
			});
			const ends = (s: string) => (s && !s.endsWith('\n') ? `${s}\n` : s);
			let take =
				choice === 'both' ? ends(p.ours) + p.theirs : choice === 'theirs' ? p.theirs : p.ours;
			// at the very end Git adds a line end that neither has
			const whole = choice === 'theirs' || choice === 'both' ? hers : mine;
			if (i === pieces.length - 1 && take && !whole.endsWith('\n')) take = take.replace(/\n$/, '');
			text += take;
		}
		as({ text }, true);
	}

	const usedOurs = new Set<Item>();
	const usedTheirs = new Set<Item>();
	for (const b of base) {
		const [o, t] = [oursOf(b), theirsOf(b)];
		if (o) usedOurs.add(o);
		if (t) usedTheirs.add(t);
		if (o && t)
			await both(o, t, b, o.path === b.path ? t.path : o.path, t.mode === b.mode ? o.mode : t.mode);
		else if (o || t) {
			const left = (o ?? t)!;
			if (same(left, b)) continue; // one deleted it, the other did nothing
			const k = key('deleted', b.path, o?.oid ?? null, t?.oid ?? null);
			const choice = chosen(k);
			places.push({
				...{ kind: 'deleted', key: k, path: left.path, choice, by: o ? 'theirs' : 'ours' },
				...{
					text: left.text ?? null,
					was: b.text ?? null,
					blob: (o ? o.blob : t!.text === undefined && t!.oid) || null
				},
				size: left.size ?? left.text?.length ?? 0
			});
			// (undecided it stays, so that nothing gets lost)
			if (o ? choice !== 'theirs' : choice !== 'ours')
				(o ? files : extra).push({
					path: left.path,
					mode: left.mode,
					...(o ? { ours: o, is: 'ours' } : { theirs: t, is: 'theirs' }),
					style: left
				});
		}
	}
	const added = new Map(theirs.filter((t) => !usedTheirs.has(t)).map((t) => [t.path, t]));
	for (const o of ours) {
		if (usedOurs.has(o)) continue;
		const t = added.get(o.path);
		if (t) {
			added.delete(o.path);
			await both(o, t, undefined, o.path, t.mode);
		} else files.push({ path: o.path, mode: o.mode, ours: o, is: 'ours', style: o });
	}
	for (const t of added.values())
		extra.push({ path: t.path, mode: t.mode, theirs: t, is: 'theirs', style: t });

	// no two under one name, and none that is also a folder
	const names = new Set<string>();
	const folders = new Set<string>();
	const above = (p: string) =>
		p
			.split('/')
			.slice(1)
			.map((_, i) =>
				p
					.split('/')
					.slice(0, i + 1)
					.join('/')
			);
	const free = (p: string) =>
		!names.has(p) && !folders.has(p) && !above(p).some((d) => names.has(d));
	for (const f of [...files, ...extra]) {
		let path = f.path;
		for (let n = 2; !free(path); n++) path = numbered(f.path, n);
		f.path = path;
		names.add(path);
		for (const d of above(path)) folders.add(d);
	}
	return { files: [...files, ...extra], places };
}

/** What this changes in the document. */
export function effects(ours: Item[], files: Merged[]): GitFile[] {
	const out: GitFile[] = [];
	const stay = new Set(files.map((f) => f.ours));
	for (const f of files) {
		const { path, ours: o, theirs: t, is, together } = f;
		const more = together && { together };
		if (!o) out.push({ path, kind: 'new' });
		else if (typeof is === 'object' ? is.text !== o.text : is === 'theirs' && !same(o, t!))
			out.push({
				path,
				kind: (typeof is === 'object' ? is.text : t!.text) === undefined ? 'replaced' : 'changed',
				...more
			});
		else if (o.path !== path) out.push({ path, kind: 'renamed', was: o.path });
	}
	for (const o of ours) if (!stay.has(o)) out.push({ path: o.path, kind: 'deleted' });
	return out.sort((a, b) => (a.path < b.path ? -1 : 1));
}
