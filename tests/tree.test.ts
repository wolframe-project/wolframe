import { expect, test } from 'bun:test';
import { free, rows } from '../src/lib/tree.ts';

const files = ['main.typ', 'ch10.typ', 'ch2.typ', 'img/b/x.png', 'img/a.svg', 'template/t.typ'].map(
	(path) => ({ id: path, path })
);
const shown = (...a: Parameters<typeof rows>) => rows(...a).map((r) => `${r.depth} ${r.path}`);

test('folders first, numbers in their order, empty and closed folders', () => {
	expect(shown(files, ['new/deep'], new Set(['template']))).toEqual([
		'0 img',
		'1 img/b',
		'2 img/b/x.png',
		'1 img/a.svg',
		'0 new',
		'1 new/deep',
		'0 template',
		'0 ch2.typ',
		'0 ch10.typ',
		'0 main.typ'
	]);
});
test('a free name', () => {
	expect(free('img/a.svg', (p) => p === 'img/a (2).svg')).toBe('img/a (3).svg');
	expect(free('README', () => false)).toBe('README (2)');
});
