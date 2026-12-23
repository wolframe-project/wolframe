import { describe, expect, test } from 'bun:test';
import { zipSync } from 'fflate';
import { asText, unzip, zip } from '../src/lib/zip.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const make = (files: Record<string, string>) =>
	zipSync(Object.fromEntries(Object.entries(files).map(([p, t]) => [p, enc(t)])));
const paths = (z: Uint8Array) =>
	unzip(z)
		.map((f) => f.path)
		.sort();
/** Replaces a name's bytes in the archive by others of the same length, without the UTF-8 flag. */
function renamed(z: Uint8Array, from: string, to: number[]) {
	const [out, a] = [z.slice(), enc(from)];
	expect(a.length).toBe(to.length);
	for (let i = 0; i + a.length <= out.length; i++)
		if (a.every((b, j) => out[i + j] === b)) out.set(to, i);
	return out;
}

test('out and in again gives the same files, umlauts included', () => {
	const files = [
		{ path: 'Kapitel/Einführung.typ', bytes: enc('Grüße') },
		{ path: 'bild.png', bytes: new Uint8Array([0, 255, 1, 2]) },
		{ path: 'leer.typ', bytes: new Uint8Array() }
	];
	const back = unzip(zip(files)).sort((a, b) => (a.path < b.path ? -1 : 1));
	expect(back.map((f) => ({ path: f.path, bytes: [...f.bytes] }))).toEqual(
		files.map((f) => ({ path: f.path, bytes: [...f.bytes] }))
	);
});

describe('what others put into a ZIP', () => {
	test('one wrapping folder goes, two at the top stay', () => {
		expect(paths(make({ 'thesis/main.typ': '', 'thesis/img/a.svg': '' }))).toEqual([
			'img/a.svg',
			'main.typ'
		]);
		expect(paths(make({ 'a/x.typ': '', 'b/y.typ': '' }))).toEqual(['a/x.typ', 'b/y.typ']);
	});
	test("macOS's extra files are skipped, and don't hide the wrapping folder", () => {
		expect(
			paths(
				make({ 't/main.typ': '', '__MACOSX/t/._main.typ': '', 't/.DS_Store': '', '.DS_Store': '' })
			)
		).toEqual(['main.typ']);
	});
	test('folder entries are no files', () => {
		expect(paths(make({ 'a/': '', 'a/x.typ': '', 'y.typ': '' }))).toEqual(['a/x.typ', 'y.typ']);
	});
	test('names in UTF-8 without saying so (macOS), and in the old Windows encoding', () => {
		const z = make({ 'xx.typ': '' });
		expect(paths(renamed(z, 'xx.typ', [...enc('ü.typ')]))).toEqual(['ü.typ']);
		expect(paths(renamed(z, 'xx.typ', [0x81, 0x94, ...enc('.typ')]))).toEqual(['üö.typ']);
	});
	test('backslashes of old Windows programs are folders', () => {
		expect(paths(make({ 'a\\x.typ': '', 'y.typ': '' }))).toEqual(['a/x.typ', 'y.typ']);
	});
});

describe('refused, with a reason', () => {
	for (const bad of ['../x.typ', 'a/../../x.typ', '/etc/x', '..\\x.typ'])
		test(bad, () => expect(() => unzip(make({ [bad]: '', 'y.typ': '' }))).toThrow(/name.*x/));
	test('not a ZIP', () => {
		expect(() => unzip(enc('hello, this is no archive at all'))).toThrow('not a ZIP');
		expect(() => unzip(new Uint8Array())).toThrow('not a ZIP');
	});
	test('cut off in the middle', () => {
		const z = make({ 'a.typ': 'x'.repeat(999), 'b.typ': '' });
		expect(() => unzip(z.slice(0, z.length / 2))).toThrow('not a ZIP');
	});
	test('empty', () => expect(() => unzip(make({ '.DS_Store': '' }))).toThrow('no files'));
	test('2,000 files are fine, one more is not', () => {
		const n = (k: number) =>
			make(Object.fromEntries(Array.from({ length: k }, (_, i) => [`${i}.typ`, ''])));
		expect(unzip(n(2000))).toHaveLength(2000);
		expect(() => unzip(n(2001))).toThrow('2,000');
	});
	test('more than 200 MB unpacked, before unpacking it', () => {
		const part = new Uint8Array(70 * 2 ** 20);
		const z = zipSync({ a: part, b: part, c: part }, { level: 1 });
		expect(z.length).toBeLessThan(2 ** 21);
		const t = performance.now();
		expect(() => unzip(z)).toThrow('200 MB');
		expect(performance.now() - t).toBeLessThan(1000);
	});
});

test('text or blob', () => {
	expect(asText('a/refs.BIB', enc('ä'))).toBe('ä');
	expect(asText('a.typ', new Uint8Array([0xff, 0xfe]))).toBeNull();
	expect(asText('a.svg', enc('<svg/>'))).toBeNull();
	expect(asText('typ', enc('x'))).toBeNull();
});
