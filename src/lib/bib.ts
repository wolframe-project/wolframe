// Sources: BibTeX entries, read for lists and written from what Crossref knows (server/sources.ts).
import type * as Y from 'yjs';
import { write } from './across.ts';
import type { Change } from './core/types.ts';
import { addText, cleanPath, files, type FileEntry } from './project.ts';

/** All of it is text of others: single lines, but nothing else is certain. */
export type Source = {
	/** Crossref's: "journal-article". */
	type: string;
	title: string;
	authors: { family: string; given: string }[];
	year: string;
	/** The journal, or the book a chapter is in. */
	within: string;
	publisher: string;
	volume: string;
	issue: string;
	pages: string;
	doi: string;
	isbn: string;
};
/** One that the document has. */
export type Entry = {
	key: string;
	title: string;
	/** Family names: "Crank, Nicolson". */
	authors: string;
	year: string;
	within: string;
	doi: string;
};

const TYPES: Record<string, string> = {
	'journal-article': 'article',
	book: 'book',
	monograph: 'book',
	'edited-book': 'book',
	'reference-book': 'book',
	'book-chapter': 'incollection',
	'book-section': 'incollection',
	'proceedings-article': 'inproceedings',
	proceedings: 'proceedings',
	dissertation: 'phdthesis',
	report: 'techreport'
};

const SPECIAL: Record<string, string> = {
	'\\': '\\textbackslash{}',
	'{': '\\{',
	'}': '\\}',
	'~': '\\textasciitilde{}',
	'^': '\\textasciicircum{}'
};
/** As it is written between `{` and `}`. */
const tex = (s: string) =>
	s
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/[\\{}~^&%$#_]/g, (c) => SPECIAL[c] ?? `\\${c}`);
/** Styles write titles small: names like "DNA" or "LaTeX" have to say that they stay. */
const title = (s: string) => tex(s).replace(/(?<![\\\p{L}])\p{L}+\p{Lu}\p{L}*/gu, '{$&}');

/** Would be taken for "van der" and a name, but isn't: "Garcia y Vega", "da silva". */
const torn = (family: string) =>
	/(^|\s)\p{Ll}/u.test(family) && !/^(\p{Ll}\S*\s+)+\p{Lu}\S*$/u.test(family.trim());

/** The entry for a `.bib` file. */
export function entry(s: Source, key: string): string {
	const kind = Object.hasOwn(TYPES, s.type) ? TYPES[s.type] : 'misc';
	const inside = { article: 'journal', incollection: 'booktitle', inproceedings: 'booktitle' }[
		kind
	];
	const person = (p: Source['authors'][number]) =>
		// (without a first name it is an institution, or somebody with one name)
		p.given
			? `${torn(p.family) ? `{${tex(p.family)}}` : tex(p.family)}, ${tex(p.given)}`
			: `{${tex(p.family)}}`;
	const fields: [string, string][] = [
		['author', s.authors.map(person).join(' and ')],
		['title', title(s.title)],
		[inside ?? 'howpublished', title(s.within)],
		['year', tex(s.year)],
		['volume', tex(s.volume)],
		['number', tex(s.issue)],
		['pages', tex(s.pages).replace(/(\d)-(?=\d)/g, '$1--')],
		[
			kind === 'phdthesis' ? 'school' : kind === 'techreport' ? 'institution' : 'publisher',
			tex(s.publisher)
		],
		['isbn', tex(s.isbn)],
		// (read as it is)
		['doi', s.doi.replace(/[\s{}\\]/g, '')]
	];
	const lines = fields.filter(([, v]) => v && v !== '{}').map(([k, v]) => `  ${k} = {${v}},\n`);
	return `@${kind}{${key},\n${lines.join('')}}\n`;
}

/** "turing1937", or "turing1937a" if that is taken. */
export function keyFor(s: Source, taken: ReadonlySet<string>): string {
	const plain = (t: string) =>
		t
			.replaceAll('ß', 'ss')
			.replaceAll('ø', 'o')
			.replaceAll('æ', 'ae')
			.replaceAll('ł', 'l')
			.normalize('NFD')
			.toLowerCase()
			.replace(/[^a-z0-9]/g, '');
	const word = s.title.split(/\s+/).find((w) => plain(w).length > 3) ?? '';
	const base = (plain(s.authors[0]?.family ?? '') || plain(word) || 'source') + plain(s.year);
	if (!taken.has(base)) return base;
	for (let n = 0; ; n++) {
		const key = base + (n < 26 ? String.fromCharCode(97 + n) : `-${n}`);
		if (!taken.has(key)) return key;
	}
}

const ACCENTS: Record<string, string> = {
	'"': '\u0308',
	"'": '\u0301',
	'`': '\u0300',
	'^': '\u0302',
	'~': '\u0303',
	'=': '\u0304',
	'.': '\u0307',
	c: '\u0327',
	v: '\u030c',
	u: '\u0306',
	H: '\u030b',
	r: '\u030a'
};
const LETTERS: Record<string, string> = {
	ss: 'ß',
	o: 'ø',
	O: 'Ø',
	l: 'ł',
	L: 'Ł',
	ae: 'æ',
	AE: 'Æ',
	aa: 'å',
	AA: 'Å',
	i: 'i',
	textbackslash: '\\',
	textasciitilde: '~',
	textasciicircum: '^'
};
/** A value as it reads: accents, letters and signs behind a `\`, without the braces. */
const read = (v: string) =>
	v
		.replace(
			/\\(?:(["'`^~=.])|([cvuHr])(?![a-zA-Z]))\s*\{?\\?(\p{L})\}?|\\([a-zA-Z]+)(?:\{\}|\s+)?|\\(.)|[{}]/gsu,
			(_, sign: string, accent: string, letter: string, name: string, char: string) =>
				letter
					? (letter + ACCENTS[sign ?? accent]).normalize('NFC')
					: name
						? Object.hasOwn(LETTERS, name)
							? LETTERS[name]
							: ''
						: (char ?? '')
		)
		.replace(/\s+/g, ' ')
		.trim();

const bare = (doi: string) =>
	doi
		.trim()
		.toLowerCase()
		.replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/, '');

/** The entries of a `.bib` file. */
export function readBib(text: string): Entry[] {
	const out: Entry[] = [];
	const start = /@(\w+)\s*[{(]\s*([^\s,{}()]+)\s*,/g;
	for (let m; (m = start.exec(text));) {
		if (/^(comment|string|preamble)$/i.test(m[1])) continue;
		const fields: Record<string, string> = {};
		const name = /[\s,]*([\w-]+)\s*=\s*/y;
		let at = start.lastIndex;
		for (;;) {
			name.lastIndex = at;
			const f = name.exec(text);
			if (!f) break;
			at = name.lastIndex;
			// a value: `{…}`, `"…"` or a word, joined by `#`
			let value = '';
			for (;;) {
				const from = at;
				if (text[at] === '{' || text[at] === '"') {
					const quote = text[at++] === '"';
					for (let depth = quote ? 0 : 1; at < text.length; at++) {
						if (text[at] === '\\') at++;
						else if (text[at] === '{') depth++;
						else if (text[at] === '}') {
							if (!--depth && !quote) break;
						} else if (quote && !depth && text[at] === '"') break;
					}
					value += text.slice(from + 1, at++);
				} else {
					while (/[\w-]/.test(text[at] ?? '')) at++;
					value += text.slice(from, at);
				}
				const more = /\s*#\s*/y;
				more.lastIndex = at;
				if (at === from || !more.test(text)) break;
				at = more.lastIndex;
			}
			fields[f[1].toLowerCase()] ??= value;
		}
		start.lastIndex = Math.max(at, start.lastIndex);
		const people = (fields.author ?? fields.editor ?? '').replace(/\s+/g, ' ').split(/ and /i);
		const family = (p: string) => {
			const whole = /^\{.*\}$/.test(p.trim());
			const [last, ...first] = p.split(',');
			return read(whole || first.length ? last : (p.trim().split(' ').at(-1) ?? ''));
		};
		out.push({
			key: m[2],
			title: read(fields.title ?? ''),
			authors: people.map(family).filter(Boolean).join(', '),
			year: read(fields.year ?? fields.date ?? '').slice(0, 4),
			within: read(
				fields.journal ?? fields.journaltitle ?? fields.booktitle ?? fields.publisher ?? ''
			),
			doi: bare(read(fields.doi ?? ''))
		});
	}
	return out;
}
/** The entries of a Hayagriva file: enough to choose one. */
export function readYaml(text: string): Entry[] {
	const parts = text.split(/^(?=[^\s#-][^:\n]*:)/m);
	return parts.flatMap((part) => {
		const key = /^(["']?)(.+?)\1:/.exec(part)?.[2];
		const field = (name: string) =>
			(new RegExp(`^\\s+${name}:[ \\t]*(.*)$`, 'm').exec(part)?.[1] ?? '')
				.trim()
				.replace(/^(["'])(.*)\1$/, '$2');
		if (!key || !field('type')) return [];
		const authors = field('author').replace(/^\[(.*)\]$/, '$1');
		return [
			{
				key,
				title: field('title'),
				authors: authors
					.split(/["'],\s*["']/)
					.map((a) => a.replace(/["']/g, '').split(',')[0])
					.join(', '),
				year: field('date').slice(0, 4),
				within: field('publisher'),
				doi: bare(field('doi'))
			}
		];
	});
}

/** Without comments. */
const code = (f: FileEntry) =>
	(f.text?.toString() ?? '').replace(/\/\*[^]*?\*\//g, '').replace(/(?<!:)\/\/.*/g, '');

const isBib = (f: FileEntry) => !!f.text && f.path.endsWith('.bib');
/** The files that some `bibliography("…")` names. */
function used(all: FileEntry[]): Set<string> {
	const out = new Set<string>();
	for (const f of all) {
		if (!f.path.endsWith('.typ')) continue;
		const folder = f.path.split('/').slice(0, -1);
		for (const [, args] of code(f).matchAll(/\bbibliography\(([^)]*)\)/g))
			for (const [, path] of args.matchAll(/"([^"]+\.(?:bib|ya?ml))"/g)) {
				const parts = path.startsWith('/') ? [] : [...folder];
				for (const p of path.split('/')) {
					if (p === '..') parts.pop();
					else if (p && p !== '.') parts.push(p);
				}
				out.add(parts.join('/'));
			}
	}
	return out;
}

/** What the document has already. */
export function sources(all: FileEntry[]): Entry[] {
	const named = used(all);
	return all.flatMap((f) => {
		if (isBib(f)) return readBib(f.text!.toString());
		return f.text && /\.ya?ml$/.test(f.path) && named.has(f.path)
			? readYaml(f.text.toString())
			: [];
	});
}

/** How a source comes into the document. `entry` is empty if it has it already. */
export type Adding = {
	key: string;
	/** The `.bib` file, there or not, and what is written at its end. */
	path: string;
	entry: string;
	/** The bibliography, if there is none. */
	call: Change | null;
};

const gapAfter = (text: string) => (!text.trim() ? '' : text.endsWith('\n') ? '\n' : '\n\n');

/** Or why it can't. */
export function add(all: FileEntry[], main: string, s: Source): Adding | { reason: string } {
	const have = sources(all);
	const same = s.doi && have.find((e) => e.doi === bare(s.doi));
	if (same) return { key: same.key, path: '', entry: '', call: null };
	const named = used(all);
	const there = all.find((f) => isBib(f) && named.has(f.path));
	const yaml = all.find((f) => named.has(f.path) && !isBib(f));
	if (yaml && !there)
		return { reason: `The sources are in ${yaml.path}, where they can’t be added yet` };
	// (one that is named but isn't there yet)
	const missing = [...named].find((p) => p.endsWith('.bib') && cleanPath(p) === p);
	const old = there ?? (missing ? undefined : all.find(isBib));
	const path = old?.path ?? missing ?? 'refs.bib';

	const key = keyFor(s, new Set(have.map((e) => e.key)));
	const typ = all.filter((f) => f.path.endsWith('.typ'));
	const start = typ.find((f) => f.id === main);
	let call: Change | null = null;
	if (start && !typ.some((f) => /\bbibliography\(/.test(code(f)))) {
		const before = start.text!.toString();
		const up = start.path.includes('/') || path.includes('/') ? '/' : '';
		const text = `${gapAfter(before)}#bibliography("${up}${path}")\n`;
		call = { path: '/' + start.path, from: before.length, to: before.length, text };
	}
	return { key, path, entry: gapAfter(old?.text?.toString() ?? '') + entry(s, key), call };
}

/** Writes it, and the citation. Undone, it leaves what others have put into the file meanwhile, and
 *  the bibliography with it. */
export function bring(doc: Y.Doc, { path, entry, call }: Adding, cite: Change[]) {
	const file = () => files(doc).find((f) => f.path === path);
	const before = file()?.text?.toString() ?? '';
	let id = '';
	return {
		ground: {
			run() {
				id = file()?.id ?? addText(doc, path, '');
				if (call) write(doc, [call]);
			},
			unused: () =>
				files(doc)
					.find((f) => f.id === id)
					?.text?.toString() === before
		},
		run: () =>
			write(doc, [
				...cite,
				{ path: '/' + path, from: before.length, to: before.length, text: entry }
			])
	};
}
