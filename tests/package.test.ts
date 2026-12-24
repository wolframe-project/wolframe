import { expect, test } from 'bun:test';
import * as Y from 'yjs';
import { isName, nearest, nextVersions, scaffold, setVersion } from '../src/lib/package.ts';
import { addText, files } from '../src/lib/project.ts';
import { manifest } from '../src/lib/server/manifest.ts';

test('names and next versions', () => {
	expect(['sheet', 'a-b_1'].every(isName)).toBe(true);
	expect(['', 'Sheet', '1a', 'a b', 'a\n'].some(isName)).toBe(false);
	expect(nextVersions('1.9.3')).toEqual(['1.9.4', '1.10.0', '2.0.0']);
});
test('a new package is a valid one', () => {
	for (const template of [false, true]) {
		const all = Object.entries(scaffold('ann/sheet', template)).map(([path, text]) => ({
			path,
			text
		}));
		expect(manifest(all)).toEqual({
			name: 'sheet',
			version: '0.1.0',
			entrypoint: 'lib.typ',
			description: '',
			template: template ? { path: 'template', entrypoint: 'main.typ' } : null
		});
	}
});
test('another version: in typst.toml and where the template imports it, and it can be undone', () => {
	const toml = `# version = "9.9.9"\n[tool.x]\nversion = "8.0.0"\n[package]\nname = "p"\nversion = '1.0.0' # now\nentrypoint = "l.typ"\n[other]\nversion = "7.0.0"\n`;
	const d = new Y.Doc();
	addText(d, 'typst.toml', toml);
	addText(
		d,
		't/main.typ',
		'#import "@ann/p:1.0.0": a\n#import "@ann/pp:1.0.0"\n#import "@eve/p:1.0.0"\n"@ann/p:1.0.0"'
	);
	const managers = new Map<string, Y.UndoManager>();
	const undo = (text: Y.Text, id: string) => {
		if (!managers.has(id)) managers.set(id, new Y.UndoManager(text, { trackedOrigins: new Set() }));
		return managers.get(id)!;
	};
	const of = (path: string) => files(d).find((f) => f.path === path)!;
	setVersion(files(d), 'ann/p', '1.0.10', undo);
	expect(of('typst.toml').text!.toString()).toBe(toml.replace("'1.0.0'", "'1.0.10'"));
	expect(of('t/main.typ').text!.toString()).toBe(
		'#import "@ann/p:1.0.10": a\n#import "@ann/pp:1.0.0"\n#import "@eve/p:1.0.0"\n"@ann/p:1.0.10"'
	);
	managers.get(of('typst.toml').id)!.undo();
	expect(of('typst.toml').text!.toString()).toBe(toml);
	const none = new Y.Doc();
	addText(none, 'typst.toml', '[package]\nname = "p"\n[x]\nversion = "1.0.0"');
	expect(() => setVersion(files(none), 'ann/p', '2.0.0', undo)).toThrow();
});
test('a place that has moved is found again by its name', () => {
	const text = 'box box-x\n#let box-x = 1\n#let box = 2\n#box';
	expect(nearest(text, 0, 'box')).toBe(text.indexOf('box = 2'));
	expect(nearest('a sheet b sheet', 11, 'sheet')).toBe(10);
	expect(nearest('nothing', 3, 'sheet')).toBe(3);
	expect(nearest('nothing', 3, '')).toBe(3);
});
