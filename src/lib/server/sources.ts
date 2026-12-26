// Looking for sources at Crossref. The browser asks us, we ask them: they learn what was looked for,
// but not by whom.
import type { Source } from '#lib/bib.ts';
import { Unavailable } from './packages.ts';

const CROSSREF = 'https://api.crossref.org/works';
const FIELDS =
	'DOI,title,author,editor,issued,container-title,type,publisher,volume,issue,page,ISBN';
const ROWS = 8;
/** At once, for everybody: Crossref asks for few. */
const LANES = 3;
/** For one user in a minute. */
const OFTEN = 30;
const KEPT = 200;

const text = (v: unknown): string => {
	const s = Array.isArray(v) ? v[0] : v;
	if (typeof s !== 'string' && typeof s !== 'number') return '';
	return String(s)
		.replace(/<\/?[a-z][^<>]*>/gi, '') // "<i>E. coli</i>"
		.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e: string) => {
			return { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' }[e] ?? "'";
		})
		.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ')
		.trim()
		.slice(0, 500);
};

/** "TURING" */
const quiet = (family: string) =>
	family.length > 3 && family === family.toUpperCase()
		? family.replace(/(\p{L})(\p{L}+)/gu, (_, a: string, b: string) => a + b.toLowerCase())
		: family;

/** One answer of theirs, whatever is in it. Null if it has no title. */
export function source(v: unknown): Source | null {
	if (!v || typeof v !== 'object') return null;
	const w = v as Record<string, unknown>;
	const people = [w.author, w.editor].find((p) => Array.isArray(p) && p.length) as unknown[];
	const issued = (w.issued as { 'date-parts'?: unknown[][] } | undefined)?.['date-parts'];
	const title = text(w.title);
	if (!title) return null;
	return {
		type: text(w.type),
		title,
		authors: (people ?? []).slice(0, 50).flatMap((p) => {
			const { family, given, name } = (p ?? {}) as Record<string, unknown>;
			const last = text(family) || text(name);
			const first = text(family) && text(given);
			return last ? [{ family: first ? quiet(last) : last, given: first }] : [];
		}),
		year: /^\d{1,4}$/.exec(text(issued?.[0]))?.[0] ?? '',
		within: text(w['container-title']),
		publisher: text(w.publisher),
		volume: text(w.volume),
		issue: text(w.issue),
		pages: text(w.page),
		doi: text(w.DOI),
		isbn: text(w.ISBN)
	};
}

let running = 0;
const waiting: (() => void)[] = [];
async function lane<T>(run: () => Promise<T>): Promise<T> {
	if (running >= LANES) await new Promise<void>((ok) => waiting.push(ok));
	else running++;
	try {
		return await run();
	} finally {
		const next = waiting.shift();
		if (next) next();
		else running--;
	}
}

async function ask(url: string): Promise<Source[]> {
	try {
		const r = await fetch(url, {
			signal: AbortSignal.timeout(10_000),
			headers: { 'user-agent': 'Wolframe (Typst editor)', accept: 'application/json' }
		});
		if (r.status === 404) return [];
		if (!r.ok) throw new Error(`answered ${r.status}`);
		const { message } = (await r.json()) as { message?: { items?: unknown } };
		const items = Array.isArray(message?.items) ? message.items : [message];
		return items.map(source).filter((s) => s !== null);
	} catch (e) {
		throw new Unavailable(`Crossref: ${(e as Error).message}`);
	}
}

const known = new Map<string, Promise<Source[]>>();
const asked = new Map<string, number[]>();

/** The user has asked too often. */
export class TooOften extends Error {}

/** By author and title, or the one with this DOI. */
export function look(user: string, query: string): Promise<Source[]> {
	const q = query.replace(/\s+/g, ' ').trim().slice(0, 300);
	const doi = /\b10\.\d{4,9}\/[^\s"<>]+/.exec(q)?.[0].replace(/[.,;)]+$/, '');
	const old = known.get(doi ?? q);
	if (old) return old;
	if (!doi && q.length < 3) return Promise.resolve([]);

	const minute = (asked.get(user) ?? []).filter((t) => t > Date.now() - 60_000);
	if (minute.length >= OFTEN) return Promise.reject(new TooOften());
	asked.set(user, [...minute, Date.now()]);

	const url = doi
		? `${CROSSREF}/${encodeURIComponent(doi)}`
		: `${CROSSREF}?${new URLSearchParams({ 'query.bibliographic': q, rows: String(ROWS), select: FIELDS })}`;
	const p = lane(() => ask(url));
	known.set(doi ?? q, p);
	p.catch(() => known.delete(doi ?? q));
	if (known.size > KEPT) known.delete(known.keys().next().value!);
	return p;
}
