// What a document says about itself as a package: `typst.toml` at its top.
import { isName, VERSION } from '#lib/package.ts';

export type Manifest = {
	name: string;
	version: string;
	entrypoint: string;
	description: string;
	/** A folder that a new document can start from, and the main file in it. */
	template: { path: string; entrypoint: string } | null;
};
export type Fault = { fault: string };

const WHOLE = new RegExp(`^${VERSION}$`);

type Table = Record<string, unknown>;
const table = (v: unknown): Table | null =>
	v && typeof v === 'object' && !Array.isArray(v) ? (v as Table) : null;
/** `./a//b/` → `a/b` */
const tidy = (path: string) =>
	path
		.split('/')
		.filter((s) => s && s !== '.')
		.join('/');

const parse = (text: string) => {
	try {
		return { value: Bun.TOML.parse(text) as Table };
	} catch (e) {
		return { error: (e as Error).message.replace(/^TOML Parse error: /, '') };
	}
};
/** Bun doesn't say where: it is the first line from which on no part of the text can be read. */
function broken(text: string, error: string): Fault {
	const lines = text.split('\n');
	let n = lines.length;
	if (n <= 500) while (n > 1 && parse(lines.slice(0, n - 1).join('\n')).error) n--;
	return { fault: `typst.toml, line ${n}: ${error}` };
}

const texts = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string');
/** What Typst can't read (`PackageManifest` in typst-syntax): a release with it would be broken for
 *  good, and its author wouldn't notice. */
function unreadable(p: Table, template: Table | null, tool: unknown): string | null {
	for (const key of ['authors', 'keywords', 'categories', 'disciplines', 'exclude'])
		if (p[key] !== undefined && !texts(p[key]))
			return `${key} in typst.toml has to be a list of texts.`;
	for (const [key, v] of [
		...['license', 'homepage', 'repository'].map((key) => [key, p[key]] as const),
		['thumbnail', template?.thumbnail] as const
	])
		if (v !== undefined && typeof v !== 'string') return `${key} in typst.toml has to be a text.`;
	const { compiler } = p;
	if (
		compiler !== undefined &&
		!(typeof compiler === 'string' && /^\d{1,9}(\.\d{1,9}){0,2}$/.test(compiler))
	)
		return 'compiler in typst.toml has to be a version in quotes, like "0.14.0".';
	if (tool !== undefined && !(table(tool) && Object.values(table(tool)!).every(table)))
		return '[tool] in typst.toml can only hold tables, like [tool.name].';
	return null;
}

/** Null if there is no `typst.toml`: not a package. */
export function manifest(files: { path: string; text?: unknown }[]): Manifest | Fault | null {
	const text = files.find((f) => f.path === 'typst.toml')?.text;
	if (text === undefined) return null;
	const { value, error } = parse(String(text));
	if (error !== undefined) return broken(String(text), error);
	const p = table(value!.package);
	if (!p) return { fault: 'typst.toml has no [package].' };
	for (const key of ['name', 'version', 'entrypoint'])
		if (p[key] === undefined) return { fault: `typst.toml has no ${key}.` };
	const { name, version, entrypoint, description = '' } = p;
	if (typeof name !== 'string' || !isName(name))
		return {
			fault: `The name “${name}” can't be used: only small letters, digits, - and _, starting with a letter.`
		};
	if (typeof version !== 'string' || !WHOLE.test(version))
		return { fault: `The version “${version}” has to be three numbers in quotes, like "1.0.0".` };
	const there = (path: string) => files.some((f) => f.path === path);
	if (typeof entrypoint !== 'string' || !there(tidy(entrypoint)))
		return { fault: `typst.toml names “${entrypoint}” as entrypoint. There is no such file.` };
	if (typeof description !== 'string')
		return { fault: 'The description in typst.toml is not a text.' };

	let template: Manifest['template'] = null;
	if (value!.template !== undefined) {
		const t = table(value!.template);
		if (typeof t?.path !== 'string' || typeof t.entrypoint !== 'string')
			return { fault: '[template] in typst.toml needs a path and an entrypoint.' };
		template = { path: tidy(t.path), entrypoint: tidy(t.entrypoint) };
		const main = tidy(`${t.path}/${t.entrypoint}`);
		if (!there(main))
			return {
				fault: `typst.toml names “${main}” as the template's entrypoint. There is no such file.`
			};
	}
	const fault = unreadable(p, table(value!.template), value!.tool);
	if (fault) return { fault };
	return { name, version, entrypoint: tidy(entrypoint), description, template };
}
