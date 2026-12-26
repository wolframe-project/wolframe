import { expect, test } from 'bun:test';
import * as tabs from '../src/lib/tabs.ts';
import { find } from '../src/lib/find.ts';

const open = (...ids: string[]) => ids.reduce(tabs.opened, tabs.none);
const shown = (t: tabs.Tabs) => t.list.map((id) => (id === t.preview ? `(${id})` : id)).join(' ');

test('the first one stays, then one tab is for looking', () => {
	let t = tabs.kept(open('a'), 'a');
	t = tabs.opened(t, 'b');
	expect(shown(t)).toBe('a (b)');
	t = tabs.opened(t, 'c');
	expect(shown(t)).toBe('a (c)');
	t = tabs.opened(tabs.kept(t, 'c'), 'd');
	expect(shown(t)).toBe('a c (d)');
	// one that is there is only shown
	expect(shown(tabs.opened(t, 'a'))).toBe('a c (d)');
});
test('a new one comes beside the one it was opened from', () => {
	let t = tabs.kept(tabs.kept(open('a'), 'a'), 'a');
	t = tabs.kept(tabs.opened(t, 'b'), 'b');
	t = tabs.opened(tabs.opened(t, 'a'), 'c');
	expect(shown(t)).toBe('a (c) b');
});
test('closing goes to the one used last', () => {
	let t = tabs.none;
	for (const id of ['a', 'b', 'c', 'a']) t = tabs.kept(tabs.opened(t, id), id);
	const r = tabs.closed(t, 'a');
	expect(shown(r)).toBe('b c');
	expect(tabs.last(r)).toBe('c');
	// the last one can't be closed
	const one = tabs.kept(open('a'), 'a');
	expect(tabs.closed(one, 'a')).toBe(one);
});
test('deleted files are gone, and nothing changes otherwise', () => {
	const t = tabs.opened(tabs.kept(open('a'), 'a'), 'b');
	expect(shown(tabs.only(t, new Set(['a'])))).toBe('a');
	expect(tabs.only(t, new Set(['a', 'b', 'c']))).toBe(t);
});
test('sorting, and closing the others', () => {
	let t = tabs.none;
	for (const id of ['a', 'b', 'c']) t = tabs.kept(tabs.opened(t, id), id);
	expect(shown(tabs.moved(t, 'a', 'c'))).toBe('b c a');
	expect(shown(tabs.moved(t, 'c', 'a'))).toBe('c a b');
	expect(shown(tabs.others(t, 'b'))).toBe('b');
});
test('what is remembered is read with care', () => {
	expect(tabs.read({ list: ['a', 1, 'a'], used: 'x' })).toEqual({
		list: ['a'],
		preview: '',
		used: []
	});
	expect(tabs.read(null)).toEqual(tabs.none);
});

test('finds by any part, the beginning first', () => {
	const all = ['Other boundaries', 'Boundary values', 'Abounding', 'Heat'];
	const names = (q: string) => find(all, (s) => [s], q).map((f) => f.item);
	expect(names('bou')).toEqual(['Boundary values', 'Other boundaries', 'Abounding']);
	expect(names('val bou')).toEqual(['Boundary values']);
	expect(names('x')).toEqual([]);
	expect(find(all, (s) => [s], 'val bou')[0].marks).toEqual([
		[0, 3],
		[9, 12]
	]);
	// the folder counts too, but isn't marked
	expect(find(['a.typ'], () => ['a.typ', 'chapters'], 'chap')[0].marks).toEqual([]);
	expect(find(['Über'], (s) => [s], 'uber').length).toBe(1);
});
