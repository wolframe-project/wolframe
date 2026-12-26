// What the tools in the text (round 8) work out without a screen.
import { expect, test } from 'bun:test';
import { hex, NAMES, parse, toHsv, toRgb, written } from '../src/lib/colour.ts';
import { copied, emptyTable } from '../src/lib/editor/convert.ts';
import { inTable } from '../src/lib/editor/intable.ts';
import { edits, merge, moved } from '../src/lib/edits.ts';

const apply = (a: string, b: string) =>
	edits(a, b)
		.reverse()
		.reduce((s, e) => s.slice(0, e.from) + e.insert + s.slice(e.to), a);

test('small edits', () => {
	const [a, b] = ['#table(columns:2,[a],[b])', '#table(\n  columns: 2,\n  [a],\n  [b],\n)'];
	expect(apply(a, b)).toBe(b);
	expect(edits(a, b).every((e) => e.from === e.to)).toBe(true);
	expect(edits('one two', 'one three', 5)).toEqual([{ from: 10, to: 12, insert: 'hree' }]);
	expect(edits('same', 'same')).toEqual([]);
	// 😀 and 😁 begin with the same half
	expect(edits('a😀b', 'a😁b')).toEqual([{ from: 1, to: 3, insert: '😁' }]);
});
test('two write in one text', () => {
	expect(merge('one two', 'one two!', 'zero one two')).toBe('zero one two!');
	expect(merge('one two', 'ONE two', 'one TWO')).toBe('ONE TWO');
	expect(merge('one', 'one', 'two')).toBe('two');
	expect(merge('a😀', 'a😁', 'a😂').isWellFormed()).toBe(true);
	expect(merge('one', 'two', 'one')).toBe('two');
	for (const [base, mine, theirs] of [
		['', 'mine', 'theirs'],
		['abc', 'abcX', 'abcY'],
		['abc', 'aXc', 'aYc'],
		['abc', 'abXc', 'aYc']
	]) {
		const both = merge(base, mine, theirs);
		expect(both).toContain(mine.replace(/[a-c]/g, ''));
		expect(both).toContain(theirs.replace(/[a-c]/g, ''));
	}
	expect(moved('abc', 'Xabc', 1)).toBe(2);
	expect(moved('abc', 'abcX', 1)).toBe(1);
	expect(moved('abc', 'aXXc', 3)).toBe(4);
	expect(moved('abc', '', 2)).toBe(0);
});
test('colours', () => {
	expect(parse('#1e6fd9')).toEqual({ r: 30, g: 111, b: 217, a: 1 });
	expect(parse('16D')).toEqual({ r: 17, g: 102, b: 221, a: 1 });
	for (const no of ['', '#12', '#12345', 'red', '#1e6fd']) expect(parse(no)).toBeNull();
	const { h, s, v } = toHsv(parse('#1e6fd9')!);
	expect([h, s * 100, v * 100].map(Math.round)).toEqual([214, 86, 85]);
	// there and back is the same
	for (const c of [...Object.values(NAMES), '#1e6fd9', '#010203', '#fefdfc', '#1e6fd922'])
		expect(hex(toRgb(toHsv(parse(c)!)))).toBe(c);
	// dragged to black and back
	const blue = toHsv(parse('#0000ff')!);
	expect(toHsv({ r: 0, g: 0, b: 0, a: 1 }, blue)).toEqual({ ...blue, v: 0 });
	expect(written('#ff4136', Object.keys(NAMES))).toBe('red');
	expect(written('#ff4136', ['blue'])).toBe('rgb("#ff4136")');
	expect(written('#ff413680', Object.keys(NAMES))).toBe('rgb("#ff413680")');
});
test('in a table', () => {
	const at = (s: string) => inTable(s.replace('|', ''), s.indexOf('|'));
	for (const yes of [
		'#ta|ble(columns: 2)[a]',
		'#table([a], [b|])',
		'#table(columns: 2)[a][|b]',
		'#figure(table(columns: 2, [a :) ], [|b]))',
		'#table([\\]], |)',
		'#grid([1) a], table[x], [|])'
	])
		expect([yes, at(yes)]).toEqual([yes, true]);
	for (const no of [
		'|#table[a]',
		'#table([a]) |',
		'#table[a][b] and [|c]',
		'the table (|a)',
		'#mytable(|a)',
		'#stable[a|]'
	])
		expect([no, at(no)]).toEqual([no, false]);
});
test('cells that were copied', () => {
	expect(copied('', 'a\tb*\r\nc\t\r\n')).toEqual([
		['a', 'b\\*'],
		['c', '']
	]);
	expect(copied('', 'just text')).toBeNull();
	expect(emptyTable(2, 2, true)).toBe(
		'table(\n  columns: 2,\n  table.header([], []),\n  [], [],\n)'
	);
});
