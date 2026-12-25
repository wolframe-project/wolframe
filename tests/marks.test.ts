import { describe, expect, test } from 'bun:test';
import { changesIn } from '../src/lib/editor/diff.ts';

/** Deleted text in [- -], inserted in {+ +}, whole deleted lines with ¦ before them. */
function show(a: string, b: string) {
	let out = '';
	let at = 0;
	for (const c of changesIn(a, b)) {
		out += b.slice(at, c.from);
		if (c.gone) out += `${c.lines ? '¦' : ''}[-${c.gone}-]`;
		if (c.to > c.from) out += `{+${b.slice(c.from, c.to)}+}`;
		at = c.to;
	}
	return out + b.slice(at);
}
describe('what changed between two texts', () => {
	test('words inside a line', () => {
		expect(show('It means many more steps.', 'It means four times as many steps.')).toMatch(
			/^It means .*\[-.*-\].*steps\.$/
		);
		expect(show('One two three', 'One 2 three')).toBe('One [-two-]{+2+} three');
	});
	test('neighbouring paragraphs are two changes', () => {
		expect(show('One a.\n\nTwo b.\n', 'One x.\n\nTwo y.\n')).toBe(
			'One [-a-]{+x+}.\n\nTwo [-b-]{+y+}.\n'
		);
	});
	test('whole lines are said to be some, wherever the comparison put their line break', () => {
		expect(show('a\nb\nc', 'a\nc')).toBe('a\n¦[-b\n-]c');
		expect(show('a\n\nb\n\nc\n', 'a\n\nc\n')).toBe('a\n\n¦[-b\n\n-]c\n');
		expect(show('a\nb', 'a')).toBe('a[-\nb-]');
	});
	test('a replacement over several lines is shown as whole lines', () => {
		expect(show('a\n== Time steps\n\nIt is not clear yet.\nz', 'a\n== Choosing the step\nz')).toBe(
			'a\n¦[-== Time steps\n\nIt is not clear yet.\n-]{+== Choosing the step\n+}z'
		);
	});
	test('nothing, everything, and emoji that share a half', () => {
		expect(changesIn('same', 'same')).toEqual([]);
		expect(show('gone\n', '')).toBe('¦[-gone\n-]');
		expect(show('', 'new')).toBe('{+new+}');
		expect(show('a 😀 b', 'a 😃 b')).toBe('a [-😀-]{+😃+} b');
	});
	test('put together again they are both texts', () => {
		const words = ['a', 'bb', '\n', '\n\n', ' ', '😀', '😃', '= H', '.'];
		let seed = 3;
		const r = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;
		for (let i = 0; i < 300; i++) {
			const make = () => Array.from({ length: r(14) }, () => words[r(words.length)]);
			const x = make();
			const y = [...x.slice(0, r(x.length + 1)), ...make(), ...x.slice(r(x.length + 1))];
			const [a, b] = [x.join(''), y.join('')];
			let [old, at] = ['', 0];
			for (const c of changesIn(a, b)) {
				expect(c.from).toBeGreaterThanOrEqual(at);
				old += b.slice(at, c.from) + c.gone;
				at = c.to;
			}
			expect(old + b.slice(at)).toBe(a);
		}
	});
});
