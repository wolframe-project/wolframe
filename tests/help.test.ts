// The help in the editor and the README say the same, and what is sent along with feedback.
import { describe, expect, test } from 'bun:test';
import { browserOf, contextOf, faultsOf } from '../src/lib/about.ts';
import { GROUPS, HELP, search } from '../src/lib/help.ts';
import { keyText } from '../src/lib/keys.ts';
import { note, noteRequest, trail } from '../src/lib/trail.ts';

const titles = (q: string, readOnly = false) => search(q, readOnly).map((f) => f.item.title);

describe('help', () => {
	test('has the keys of the README, and the README those of the help', async () => {
		const readme = await Bun.file(`${import.meta.dir}/../README.md`).text();
		const table = readme.split('## In the editor')[1].split('\n\n- ')[0];
		const inReadme = [...table.matchAll(/^\| (.+?) +\|/gm)]
			.map((m) => m[1])
			.slice(2)
			.flatMap((cell) => cell.split(/, (?!drag)/))
			.map((k) => k.replace(/ in a list.*/, '').replaceAll('`', ''));
		const inHelp = HELP.flatMap((e) => e.keys ?? []).map((k) => keyText(k, false));
		expect(inHelp.toSorted()).toEqual(inReadme.toSorted());
	});
	test('is in the order of its groups, and says everything once', () => {
		const order = HELP.map((e) => GROUPS.indexOf(e.group));
		expect(order).toEqual(order.toSorted((a, b) => a - b));
		expect(new Set(order).size).toBe(GROUPS.length);
		expect(new Set(HELP.map((e) => e.title)).size).toBe(HELP.length);
	});
	test('is found by its title first, by other words and by keys', () => {
		expect(titles('')).toHaveLength(HELP.length);
		expect(titles('cursor')[0]).toMatch(/cursor/i);
		expect(titles('multicursor')).toContain('One more cursor at the same word');
		expect(titles('rename')).toContain('Another name, everywhere');
		expect(titles('ctrl+b')).toEqual(['Bold and italic']);
		expect(titles('cmd+b')).toEqual(['Bold and italic']);
		expect(titles('⌘b')).toEqual(['Bold and italic']);
		expect(titles('xylophone')).toEqual([]);
	});
	test('readers see what they can use', () => {
		expect(titles('', true)).toContain('Quick open');
		expect(titles('', true)).not.toContain('Bold and italic');
		expect(titles('bold', true)).toEqual([]);
		const said = search('', true).map((f) => f.item.text);
		expect(said.filter((t) => /replac/i.test(t))).toEqual([]);
	});
	test('keys as they are called', () => {
		const both = (k: string) => [keyText(k, true), keyText(k, false)];
		expect(both('Mod+Shift+F')).toEqual(['⇧⌘F', 'Ctrl+Shift+F']);
		expect(both('Shift+Alt+F')).toEqual(['⇧⌥F', 'Shift+Alt+F']);
		expect(both('Mod+click')).toEqual(['⌘ click', 'Ctrl+click']);
		expect(both('Mod+Shift+Space')).toEqual(['⇧⌘ Space', 'Ctrl+Shift+Space']);
		expect(both('F2')).toEqual(['F2', 'F2']);
		expect(both('Right click')).toEqual(['Right click', 'Right click']);
	});
});

describe('what is sent along', () => {
	test('browsers by their names', () => {
		const mozilla =
			'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)';
		expect(
			browserOf(
				'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:146.0) Gecko/20100101 Firefox/146.0'
			)
		).toBe('Firefox 146 on macOS');
		expect(browserOf(`${mozilla} Chrome/143.0.0.0 Safari/537.36`)).toBe('Chrome 143 on macOS');
		expect(browserOf(`${mozilla} Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`)).toBe(
			'Edge 143 on macOS'
		);
		expect(browserOf(`${mozilla} Version/26.1 Safari/605.1.15`)).toBe('Safari 26 on macOS');
		expect(browserOf('curl/8')).toBe('');
	});
	test('errors with their lines, but not the text around them', () => {
		const text = 'SECRET\n\n  $ kin $ <eq>\nSECRET';
		const at = (from: number, path: string | null = '/ch2.typ') => ({
			severity: 'error' as const,
			message: 'unknown variable: kin',
			hints: [],
			path,
			from,
			to: from + 3,
			fixes: []
		});
		expect(faultsOf([at(12)], () => text)).toEqual([
			{ message: 'unknown variable: kin', where: 'ch2.typ, line 3', line: '$ kin $ <eq>' }
		]);
		expect(faultsOf([at(0, '@preview/x:1.0.0/lib.typ'), at(0, null)], () => null)).toEqual([
			{ message: 'unknown variable: kin', where: '@preview/x:1.0.0/lib.typ', line: '' },
			{ message: 'unknown variable: kin', where: '', line: '' }
		]);
		const many = faultsOf(
			Array.from({ length: 50 }, () => at(12)),
			() => 'x'.repeat(5000)
		);
		expect(many).toHaveLength(21);
		expect(many.at(-1)!.message).toBe('and 30 more');
		expect(many[0].line.length).toBeLessThan(310);
	});
	test('the last ten errors, without what was searched for', () => {
		for (let i = 0; i < 12; i++) note(`Error ${i}`, new Date(2026, 11, 27, 14, 31, i));
		expect(trail()).toHaveLength(10);
		expect(trail()[0]).toBe('14:31:02  Error 2');
		noteRequest('GET', '/api/search?q=SECRET', 502);
		noteRequest('POST', '/api/doc/x/updates', 0);
		expect(
			trail()
				.slice(-2)
				.map((t) => t.slice(10))
		).toEqual(['GET /api/search 502', 'POST /api/doc/x/updates no answer']);
		// tried again and again: one line, and the others stay
		for (let i = 0; i < 30; i++) noteRequest('GET', '/api/doc/x/state?sv=abc', 0);
		expect(trail()).toHaveLength(10);
		expect(trail().at(-1)).toEndWith('GET /api/doc/x/state no answer (30 times)');
		expect(trail().at(-2)).toEndWith('POST /api/doc/x/updates no answer');
		note('x'.repeat(5000));
		expect(trail().at(-1)!.length).toBeLessThan(320);
	});
	test('in the order of the dialog', () => {
		const c = contextOf(
			{ page: 'Documents' },
			{
				...{ path: '/', at: new Date(2026, 11, 27, 14, 32), build: 'cf773bd, 2026-12-26' },
				...{ agent: 'curl/8', width: 1440, height: 900, dark: false, language: 'de', trail: [] }
			}
		);
		expect(c.rows).toEqual([
			['Page', 'Documents, /'],
			['Time', '27 December 2026 at 14:32'],
			['Wolframe', 'cf773bd, 2026-12-26'],
			['Browser', 'curl/8'],
			['Window', '1440 × 900, light, language de']
		]);
	});
});
