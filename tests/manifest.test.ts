import { expect, test } from 'bun:test';
import { manifest } from '../src/lib/server/manifest.ts';

const TOML = '[package]\nname = "sheet"\nversion = "1.0.0"\nentrypoint = "lib.typ"\n';
const of = (toml: string | null, ...paths: string[]) =>
	manifest([
		...(toml === null ? [] : [{ path: 'typst.toml', text: toml }]),
		...['lib.typ', ...paths].map((path) => ({ path, text: '' }))
	]);
const fault = (toml: string, ...paths: string[]) => {
	const m = of(toml, ...paths);
	return m && 'fault' in m ? m.fault : `no fault: ${JSON.stringify(m)}`;
};

test('no typst.toml at the top: not a package', () => {
	expect(of(null)).toBeNull();
	expect(of(null, 'sub/typst.toml')).toBeNull();
});
test('what a package says about itself', () => {
	expect(of(TOML)).toEqual({
		name: 'sheet',
		version: '1.0.0',
		entrypoint: 'lib.typ',
		description: '',
		template: null
	});
	const more = `${TOML}description = "Sheets"\nauthors = ["x"]\n[template]\npath = "./template/"\nentrypoint = "main.typ"\n`;
	expect(of(more, 'template/main.typ')).toMatchObject({
		description: 'Sheets',
		template: { path: 'template', entrypoint: 'main.typ' }
	});
});
test('a broken file: the message names the line', () => {
	expect(fault('[package]\nname = "a"\nversion =\nentrypoint = "lib.typ"\n')).toMatch(
		/^typst\.toml, line 3: missing value/i
	);
	// an array over several lines is fine, the mistake comes later
	expect(fault('[package]\nauthors = [\n"a",\n"b"\n]\nx y\nz = 1')).toMatch(/line 6: /);
});
test('what is missing or wrong is named', () => {
	expect(fault('')).toBe('typst.toml has no [package].');
	expect(fault('package = 3')).toBe('typst.toml has no [package].');
	expect(fault(TOML.replace(/name.*\n/, ''))).toBe('typst.toml has no name.');
	for (const bad of ['Sheet', 'übung', '1a', 'a b', '-a', '', 'a'.repeat(65)])
		expect(fault(TOML.replace('"sheet"', `"${bad}"`))).toMatch(/^The name .* can't be used/);
	for (const bad of ['"1.0"', '"01.0.0"', '"1.0.0-beta"', '1.0', '"v1.0.0"', '"1.0.99999999999"'])
		expect(fault(TOML.replace('"1.0.0"', bad))).toMatch(/^The version .* three numbers/);
	expect(fault(TOML.replace('lib.typ', 'src/lib.typ'))).toBe(
		'typst.toml names “src/lib.typ” as entrypoint. There is no such file.'
	);
	expect(fault(TOML.replace(/entry.*\n/, ''))).toBe('typst.toml has no entrypoint.');
	expect(fault(`${TOML}description = 4`)).toBe('The description in typst.toml is not a text.');
	const t = (s: string) => fault(`${TOML}[template]\n${s}`, 'template/main.typ');
	expect(t('path = "template"')).toBe('[template] in typst.toml needs a path and an entrypoint.');
	expect(t('path = "template"\nentrypoint = "x.typ"')).toBe(
		`typst.toml names “template/x.typ” as the template's entrypoint. There is no such file.`
	);
	expect(t('path = "../template"\nentrypoint = "main.typ"')).toMatch(/There is no such file/);
});
test('names and versions that Typst takes', () => {
	for (const ok of ['a', 'a-b_c9', 'x'.repeat(64)])
		expect(of(TOML.replace('sheet', ok))).toMatchObject({ name: ok });
	expect(of(TOML.replace('1.0.0', '0.10.123'))).toMatchObject({ version: '0.10.123' });
});
test('types that Typst refuses: a release with them could never be used', () => {
	for (const bad of [
		'authors = "Me"',
		'authors = [1]',
		'keywords = "a"',
		'categories = 1',
		'disciplines = "x"',
		'exclude = "x"'
	])
		expect(fault(TOML + bad)).toBe(`${bad.split(' ')[0]} in typst.toml has to be a list of texts.`);
	for (const bad of ['license = 3', 'homepage = []', 'repository = 1'])
		expect(fault(TOML + bad)).toBe(`${bad.split(' ')[0]} in typst.toml has to be a text.`);
	for (const bad of ['compiler = 14', 'compiler = "x"', 'compiler = "0.14.0.1"'])
		expect(fault(TOML + bad)).toMatch(/^compiler in typst\.toml has to be a version/);
	const t = `${TOML}[template]\npath = "t"\nentrypoint = "m.typ"\nthumbnail = 3`;
	expect(fault(t, 't/m.typ')).toMatch(/^thumbnail/);
	const good = `${TOML}authors = ["Me"]\nkeywords = []\nlicense = "MIT"\ncompiler = "0.14.0"\n[tool.x]\na = 1`;
	expect(of(good)).toMatchObject({ name: 'sheet' });
});
