// ZIP files to a document's files and back, for browser and server.
import { unzipSync, zipSync } from 'fflate';
import { cleanPath } from './project.ts';

export type Packed = { path: string; bytes: Uint8Array };

const MAX_FILES = 2000;
const MAX_BYTES = 200 * 2 ** 20;
const TEXT = /\.(typ|bib|csv|json|ya?ml|toml|txt|md|xml|csl)$/i;

/** Is it a file to edit, going by its name? */
export const isTextName = (path: string) => TEXT.test(path);
/** The file as text if it is one to edit, else null. */
export function asText(path: string, bytes: Uint8Array): string | null {
	if (!TEXT.test(path)) return null;
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return null;
	}
}

/** Code page 437 from 0x80 on, which Windows still writes. */
const CP437 =
	'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';
/** Names that aren't marked as UTF-8: macOS writes UTF-8 all the same. */
function name(bytes: Uint8Array): string {
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return Array.from(bytes, (b) => (b < 128 ? String.fromCharCode(b) : CP437[b - 128])).join('');
	}
}

class Refused extends Error {}

/** The files of an archive. Throws an `Error` whose message says why it can't be taken. With `only`
 *  it may hold just these files, each once and at most so large. */
export function unzip(bytes: Uint8Array, only?: Record<string, number>): Packed[] {
	const names = new Set<string>();
	const wanted = (n: string) =>
		!/(^|[\\/])(__MACOSX([\\/]|$)|\.DS_Store$)/.test(n) && !/[\\/]$/.test(n);
	let [count, size] = [0, 0];
	let all: Record<string, Uint8Array>;
	try {
		// look at the whole list first: nothing is unpacked of what will be refused
		unzipSync(bytes, {
			filter: (f) => {
				if (wanted(f.name)) {
					const large = Math.max(f.originalSize, f.compression ? 0 : f.size);
					if (only && (!(large <= only[f.name]) || names.has(f.name)))
						throw new Refused('The ZIP has something in it that doesn’t belong there.');
					names.add(f.name);
					count++;
					size += large;
				}
				return false;
			}
		});
		if (count > MAX_FILES) throw new Refused('The ZIP has more than 2,000 files.');
		if (size > MAX_BYTES) throw new Refused('The ZIP is larger than 200 MB unpacked.');
		all = unzipSync(bytes, { filenameDecoder: name, filter: (f) => wanted(f.name) });
	} catch (e) {
		throw e instanceof Refused ? e : new Error('This is not a ZIP file, or it is damaged.');
	}
	const out = Object.entries(all).map(([n, bytes]) => {
		const path = cleanPath(n.replaceAll('\\', '/'));
		if (!path) throw new Error(`The ZIP has a file with a name that can't be used: ${n}`);
		return { path, bytes };
	});
	if (!out.length) throw new Error('The ZIP has no files.');
	const top = out[0].path.split('/', 1)[0] + '/';
	if (out.every((f) => f.path.startsWith(top)))
		for (const f of out) f.path = f.path.slice(top.length);
	return out;
}

/** `level` 0 only puts them together, for what is packed already. */
export const zip = (files: Packed[], level: 0 | 6 = 6): Uint8Array =>
	zipSync(Object.fromEntries(files.map((f) => [f.path, f.bytes])), { level });
