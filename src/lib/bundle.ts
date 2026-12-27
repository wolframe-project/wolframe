// Our own packages beside a document's files, for browser and server: whoever gets the ZIP can
// compile it without Wolframe.
import type { Packed } from './zip.ts';

const IMPORT = /"@(?!preview\/|local\/)([a-z][a-z0-9_-]*\/[a-z][a-z0-9_-]*):(\d+\.\d+\.\d+)"/g;
const README = (main: string) => `This document uses packages of the Wolframe it was written in.
They are in this folder. To compile the document with Typst's command line, in the folder above:

    typst compile --package-path typst-packages "${main}"

Packages from Typst Universe (@preview) are downloaded by Typst as usual.
`;

/** The packages of our own that these files import, `markus/sheet` with its version. */
export const importsIn = (files: Packed[]): { name: string; version: string }[] => {
	const found = files.flatMap((f) =>
		f.path.endsWith('.typ')
			? [...new TextDecoder().decode(f.bytes).matchAll(IMPORT)].map(([, name, version]) => ({
					name,
					version
				}))
			: []
	);
	return [...new Map(found.map((p) => [`${p.name}:${p.version}`, p])).values()];
};

/** The files and, under `typst-packages/`, the packages of our own they import, also those that
 *  only another package imports. `get` returns the files of a package
 *  (`markus/sheet`), null if it can't be had. */
export async function withPackages(
	files: Packed[],
	main: string,
	get: (name: string, version: string) => Promise<Packed[] | null>
): Promise<{ files: Packed[]; missing: string[]; packages: string[] }> {
	const seen = new Set<string>();
	const missing: string[] = [];
	const packages: Packed[] = [];
	async function follow(from: Packed[]) {
		for (const { name, version } of importsIn(from)) {
			const spec = `${name}:${version}`;
			if (seen.has(spec)) continue;
			seen.add(spec);
			const found = await get(name, version);
			if (!found) {
				missing.push(`@${spec}`);
				continue;
			}
			for (const { path, bytes } of found)
				packages.push({ path: `typst-packages/${name}/${version}/${path}`, bytes });
			await follow(found);
		}
	}
	await follow(files);
	const specs = [...seen].map((s) => `@${s}`).filter((s) => !missing.includes(s));
	if (!packages.length) return { files, missing, packages: specs };
	packages.push({
		path: 'typst-packages/README.txt',
		bytes: new TextEncoder().encode(README(main))
	});
	// (an imported ZIP can have brought the folder along already)
	const new_ = new Set(packages.map((f) => f.path));
	return {
		files: [...files.filter((f) => !new_.has(f.path)), ...packages],
		missing,
		packages: specs
	};
}
