// What browser and server both know about own packages: names, versions, and how a new one starts.
import * as Y from 'yjs';
import type { FileEntry } from './project.ts';

export const NAME = '[a-z][a-z0-9_-]{0,63}';
/** As Typst writes them, so that every version has one address. */
export const VERSION = String.raw`(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}`;
export const isName = (s: string) => new RegExp(`^${NAME}$`).test(s);

/** Something Typst can read as a name, '' if nothing is left; what doesn't fit becomes a hyphen. */
export const asName = (s: string) =>
	s
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, '-')
		.replace(/^[^a-z]+|-+$/g, '')
		.slice(0, 50);

/** `name` with the namespace: `markus/sheet`. */
export const importLine = (name: string, version: string) => `#import "@${name}:${version}": *`;

/** The versions that can follow: something fixed, something new, something incompatible. */
export function nextVersions(version: string): [fixed: string, added: string, changed: string] {
	const [a, b, c] = version.split('.').map(Number);
	return [`${a}.${b}.${c + 1}`, `${a}.${b + 1}.0`, `${a + 1}.0.0`];
}

/** The files of a new package; `name` with the namespace. */
export function scaffold(name: string, template: boolean): Record<string, string> {
	const files: Record<string, string> = {
		'typst.toml': `[package]
name = "${name.split('/')[1]}"
version = "0.1.0"
entrypoint = "lib.typ"
description = ""
`,
		'lib.typ': `// What documents get from \`${importLine(name, '0.1.0')}\`

/// A box for what must not be missed.
#let note(body) = block(width: 100%, inset: 10pt, stroke: 0.5pt, body)
`,
		'example.typ': `// Shows the package while you write it. Documents only get what is in lib.typ.
#import "lib.typ": *

#note[Not to be missed]
`
	};
	if (!template) return files;
	files['typst.toml'] += `
# "New" → "From a template" copies this folder
[template]
path = "template"
entrypoint = "main.typ"
`;
	files['lib.typ'] += `
/// The layout of a document: \`#show: conf.with(title: [Title])\`
#let conf(title: none, body) = {
  set page(numbering: "1")
  if title != none {
    align(center, text(1.6em, strong(title)))
  }
  body
}
`;
	files['example.typ'] = files['example.typ'].replace(
		'#note',
		'#show: conf.with(title: [Example])\n\n#note'
	);
	files['template/main.typ'] = `${importLine(name, '0.1.0')}

#show: conf.with(title: [Title])

`;
	return files;
}

/** Writes another version into `typst.toml`, and into what the package's own files import of it
 *  (its template does); `name` with the namespace. As typed: `undo` gives the steps of a file. */
export function setVersion(
	files: FileEntry[],
	name: string,
	version: string,
	undo: (text: Y.Text, id: string) => Y.UndoManager
) {
	const toml = files.find((f) => f.path === 'typst.toml')?.text;
	// the first one after [package], before the next table
	const m = /^(\s*\[package\](?:(?!\n\s*\[)[^])*?\n\s*version\s*=\s*)(["'])(.*?)\2/m.exec(
		toml?.toString() ?? ''
	);
	if (!m) throw new Error('The version in typst.toml was not found');
	const old = m[3];
	for (const { id, path, text } of files) {
		if (!text) continue;
		const at: number[] = [];
		if (text === toml) at.push(m.index + m[1].length + 1);
		else if (path.endsWith('.typ')) {
			const spec = `"@${name}:${old}"`;
			const s = text.toString();
			for (let i = -1; (i = s.indexOf(spec, i + 1)) >= 0;)
				at.push(i + spec.length - 1 - old.length);
		}
		if (!at.length) continue;
		text.doc!.transact(
			() => {
				for (const i of at.reverse()) {
					text.delete(i, old.length);
					text.insert(i, version);
				}
			},
			undo(text, id)
		);
	}
}

/** Where `word` is nearest to a position, first of all where it is defined; without it, there. */
export function nearest(text: string, at: number, word: string): number {
	if (!word) return at;
	const found = (of: RegExp) =>
		[...text.matchAll(of)].map((m) => m.index + m[0].length - word.length);
	const w = word.replace(/[^\p{L}\p{N}_-]/gu, '');
	const all = found(new RegExp(`let\\s+${w}(?![\\p{L}\\p{N}_-])`, 'gu'));
	if (!all.length)
		all.push(...found(new RegExp(`(?<![\\p{L}\\p{N}_-])${w}(?![\\p{L}\\p{N}_-])`, 'gu')));
	return all.sort((a, b) => Math.abs(a - at) - Math.abs(b - at))[0] ?? at;
}
