// Typst Universe, Typst's own fonts and dictionaries, downloaded once and kept. The browser never talks to
// anyone but us.
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { FONTS } from '#lib/fonts.ts';
import { DATA_DIR } from './db.ts';

const UNIVERSE = 'https://packages.typst.org/preview';
const ASSETS = 'https://cdn.jsdelivr.net/gh/typst/typst-assets@v0.15.1/files/fonts';
const DICTIONARIES: Record<string, string> = {
	de: 'dictionary-de@3.0.0',
	en: 'dictionary-en@4.0.0',
	'en-gb': 'dictionary-en-gb@3.0.0'
};
const DAY = 86_400_000;

/** There, or whether it is can't be told now: not a 404. */
export class Unavailable extends Error {}

const running = new Map<string, Promise<string | null>>();

/** Downloads to `file`, once for all who ask meanwhile. Null if it doesn't exist there. */
function download(url: string, file: string, check?: (text: Blob) => Promise<unknown>) {
	const get = async () => {
		const part = `${file}.part`; // never half a file under its name
		try {
			const r = await fetch(url, { signal: AbortSignal.timeout(60_000) });
			if (r.status === 404) return null;
			if (!r.ok) throw new Error(`answered ${r.status}`);
			const bytes = await r.blob();
			await check?.(bytes);
			mkdirSync(dirname(file), { recursive: true });
			await Bun.write(part, bytes);
			renameSync(part, file);
			return file;
		} catch (e) {
			rmSync(part, { force: true });
			throw new Unavailable(`${url}: ${(e as Error).message}`);
		}
	};
	let p = running.get(file);
	if (!p) running.set(file, (p = get().finally(() => running.delete(file))));
	return p;
}
const kept = async (url: string, file: string) => (existsSync(file) ? file : download(url, file));

/** The archive's path here, or null if there is no such package. */
export async function packageFile(ns: string, file: string): Promise<string | null> {
	if (ns !== 'preview' || !/^[a-z0-9-]+-\d+\.\d+\.\d+\.tar\.gz$/.test(file)) return null;
	return kept(`${UNIVERSE}/${file}`, join(DATA_DIR, 'packages', file));
}

export async function font(name: string): Promise<string | null> {
	return FONTS.includes(name) ? kept(`${ASSETS}/${name}`, join(DATA_DIR, 'fonts', name)) : null;
}

/** Hunspell's two files for a language: "de.aff", "de.dic". */
export async function dictionary(file: string): Promise<string | null> {
	const [, lang, kind] = /^([a-z-]+)\.(aff|dic)$/.exec(file) ?? [];
	if (!lang || !Object.hasOwn(DICTIONARIES, lang)) return null;
	const url = `https://cdn.jsdelivr.net/npm/${DICTIONARIES[lang]}/index.${kind}`;
	return kept(url, join(DATA_DIR, 'dictionaries', `${DICTIONARIES[lang]}.${kind}`));
}

export type PackageInfo = { name: string; version: string; description: string };
const INDEX = join(DATA_DIR, 'packages', 'index.json');
let cache: { at: number; list: PackageInfo[] } | null = null;
let failed = 0;

/** The newest version of every package on Universe, by name. */
export async function index(): Promise<PackageInfo[]> {
	const age = () => (existsSync(INDEX) ? Date.now() - statSync(INDEX).mtimeMs : Infinity);
	// after a failure an old one does for ten minutes, or everybody would wait again
	if (age() > DAY && (age() === Infinity || Date.now() - failed > 600_000)) {
		try {
			await download(`${UNIVERSE}/index.json`, INDEX, async (b) => {
				if (!Array.isArray(await b.json())) throw new Error('not a list');
			});
		} catch (e) {
			failed = Date.now();
			if (age() === Infinity) throw e;
		}
	}
	if (age() === Infinity) throw new Unavailable('The package index is missing');
	const at = statSync(INDEX).mtimeMs;
	if (cache?.at !== at) cache = { at, list: newest(await Bun.file(INDEX).json()) };
	return cache.list;
}
function newest(all: PackageInfo[]): PackageInfo[] {
	const by = new Map<string, PackageInfo>();
	for (const { name, version, description } of all) {
		const old = by.get(name);
		if (!old || Bun.semver.order(version, old.version) > 0)
			by.set(name, { name, version, description });
	}
	return [...by.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
}
