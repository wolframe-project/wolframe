import { expect, test } from 'bun:test';
import { EditorSelection, EditorState } from '@codemirror/state';
import { goOn, wrap } from '../src/lib/editor/write.ts';
import { escape, table } from '../src/lib/editor/convert.ts';
import { quoted } from '../src/lib/tree.ts';

/** `|` is a cursor, `[…]` would be Typst: `<…>` is a selection. */
function state(text: string) {
	const ranges: [number, number][] = [];
	let out = '';
	for (const c of text) {
		if (c === '|') ranges.push([out.length, out.length]);
		else if (c === '<') ranges.push([out.length, -1]);
		else if (c === '>') ranges.at(-1)![1] = out.length;
		else out += c;
	}
	return EditorState.create({
		doc: out,
		extensions: EditorState.allowMultipleSelections.of(true),
		selection: EditorSelection.create(ranges.map(([a, b]) => EditorSelection.range(a, b)))
	});
}
function show(s: EditorState) {
	let out = s.doc.toString();
	for (const r of [...s.selection.ranges].reverse())
		out = r.empty
			? out.slice(0, r.from) + '|' + out.slice(r.from)
			: `${out.slice(0, r.from)}<${out.slice(r.from, r.to)}>${out.slice(r.to)}`;
	return out;
}
const bold = (text: string) => {
	const s = state(text);
	return show(s.update(wrap(s, '*')).state);
};
const enter = (text: string, marker = true) => {
	const s = state(text);
	const next = goOn(s, () => marker);
	return next && show(s.update(next).state);
};

test('bold comes and goes', () => {
	expect(bold('a <word> b')).toBe('a *<word>* b');
	expect(bold('a *<word>* b')).toBe('a <word> b');
	expect(bold('a <*word*> b')).toBe('a <word> b');
	expect(bold('a |')).toBe('a *|*');
	expect(bold('a *|*')).toBe('a |');
});
test('bold with several cursors', () => {
	expect(bold('<a> <b>')).toBe('*<a>* *<b>*');
	expect(bold('*<a>* *<b>*')).toBe('<a> <b>');
	// some are, some aren't: all get it
	expect(bold('*<a>* <b>')).toBe('**<a>** *<b>*');
});

test('Enter goes on with a list', () => {
	expect(enter('- one|')).toBe('- one\n- |');
	expect(enter('  + one| two')).toBe('  + one\n  + | two');
	expect(enter('9. one|')).toBe('9. one\n10. |');
	expect(enter('/ Term: text|')).toBe('/ Term: text\n/ |');
});
test('Enter on an empty item ends it', () => {
	expect(enter('- one\n- |')).toBe('- one\n|');
	expect(enter('- one\n  - |')).toBe('- one\n|');
});
test('Enter does nothing special elsewhere', () => {
	expect(enter('text|')).toBeNull();
	expect(enter('- one|', false)).toBeNull();
	expect(enter('|- one')).toBeNull();
	expect(enter('- one|\ntext|')).toBeNull();
});
test('Enter goes on with a comment', () => {
	expect(enter('/// one|')).toBe('/// one\n/// |');
	expect(enter('  /// one|', false)).toBe('  /// one\n  /// |');
	expect(enter('///|\n#let a = 1')).toBe('///\n/// |\n#let a = 1');
	expect(enter('/// a\n///\n/// |')).toBe('/// a\n///\n|');
	expect(enter('// one|')).toBeNull();
});

test('text stays text', () => {
	expect(escape('a_b*c #d $1 @x <y> [z] \\ `q` ~')).toBe(
		'a\\_b\\*c \\#d \\$1 \\@x \\<y\\> \\[z\\] \\\\ \\`q\\` \\~'
	);
	expect(escape('https://a.b')).toBe('https:\\//a.b');
	expect(escape('- 5')).toBe('\\- 5');
	expect(escape('1. x')).toBe('1\\. x');
	expect(escape('= x')).toBe('\\= x');
	expect(escape('-5')).toBe('-5');
	expect(escape('-- a---b ...')).toBe('\\-\\- a\\-\\-\\-b \\...');
});
test('tables', () => {
	const t = (...texts: string[]) => texts.map((text) => ({ text }));
	expect(table([t('a', ' b\n c '), t('1', '2')])).toBe(
		'table(\n  columns: 2,\n  [a], [b c],\n  [1], [2],\n)'
	);
	expect(table([[{ text: 'H', head: true, colspan: 2 }], t('1', '2')])).toBe(
		'table(\n  columns: 2,\n  table.header(table.cell(colspan: 2)[H]),\n  [1], [2],\n)'
	);
	// a cell that reaches down into rows that are then shorter
	expect(table([[{ text: 'x', rowspan: 2 }, { text: 'y' }], t('z')])).toBe(
		'table(\n  columns: 2,\n  table.cell(rowspan: 2)[x], [y],\n  [z],\n)'
	);
	// short rows are filled, or the next one would move up
	expect(table([t('a', 'b', 'c'), t('d', 'e'), t('f', 'g', 'h')])).toBe(
		'table(\n  columns: 3,\n  [a], [b], [c],\n  [d], [e], [],\n  [f], [g], [h],\n)'
	);
	// never further than the table; 0 = to its end
	for (const rowspan of [0, 5])
		expect(table([[{ text: 'x', rowspan }, { text: 'y' }], t('z')])).toContain('(rowspan: 2)[x]');
	expect(table([t('a', 'b')], 'It_s')).toBe(
		'figure(\n  caption: [It\\_s],\n  table(\n    columns: 2,\n    [a], [b],\n  ),\n)'
	);
});

test('the path as it is written in a file', () => {
	expect(quoted('images/a.png', 'main.typ')).toBe('"images/a.png"');
	expect(quoted('ch/a.png', 'ch/one.typ')).toBe('"a.png"');
	expect(quoted('images/a.png', 'ch/one.typ')).toBe('"/images/a.png"');
	expect(quoted('a"b.png', 'main.typ')).toBe('"a\\"b.png"');
});
