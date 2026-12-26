// Keys that save typing: bold and italic, and lists and `///` comments that go on with Enter.
import {
	EditorSelection,
	type EditorState,
	type SelectionRange,
	type TransactionSpec
} from '@codemirror/state';

/** Puts `mark` around each selection, or takes it away where it is around all of them. */
export function wrap(state: EditorState, mark: string, chosen: EditorSelection = state.selection) {
	const n = mark.length;
	const text = (from: number, to: number) => state.sliceDoc(Math.max(0, from), to);
	const outside = (from: number, to: number) =>
		text(from - n, from) === mark && text(to, to + n) === mark;
	const inside = (from: number, to: number) =>
		to - from >= 2 * n && text(from, from + n) === mark && text(to - n, to) === mark;
	const on = chosen.ranges.every((r) => outside(r.from, r.to) || inside(r.from, r.to));
	const at = state.update({ selection: chosen }).state;
	return {
		...at.changeByRange(({ from, to }: SelectionRange) => {
			if (!on)
				return {
					changes: [
						{ from, insert: mark },
						{ from: to, insert: mark }
					],
					range: EditorSelection.range(from + n, to + n)
				};
			if (inside(from, to) && !outside(from, to))
				return {
					changes: [
						{ from, to: from + n },
						{ from: to - n, to }
					],
					range: EditorSelection.range(from, to - 2 * n)
				};
			return {
				changes: [
					{ from: from - n, to: from },
					{ from: to, to: to + n }
				],
				range: EditorSelection.range(from - n, to - n)
			};
		}),
		userEvent: 'input',
		scrollIntoView: true
	};
}

/** What Enter does in a list or a `///` comment; null = nothing special. `isMarker` says whether
 *  what stands at a place really is the marker of a list. */
export function goOn(
	state: EditorState,
	isMarker: (at: number) => boolean
): TransactionSpec | null {
	type Next = { next: string } | { end: { from: number; to: number } };
	const nexts = state.selection.ranges.map((r): Next | null => {
		const line = state.doc.lineAt(r.from);
		const before = line.text.slice(0, r.from - line.from);
		const doc = /^(\s*)\/\/\/ ?/.exec(before);
		if (doc) {
			const empty = /^\s*\/\/\/\s*$/;
			const above = line.number > 1 && state.doc.line(line.number - 1).text;
			if (r.empty && empty.test(line.text) && above && empty.test(above))
				return { end: { from: line.from + doc[1].length, to: line.to } };
			return { next: `${doc[1]}/// ` };
		}
		const item = /^(\s*)([-+/]|\d+\.)(\s+)/.exec(before);
		if (!item || !isMarker(line.from + item[1].length)) return null;
		const [all, indent, mark, space] = item;
		if (r.empty && line.text.length <= all.length) return { end: { from: line.from, to: line.to } };
		const next = /\d/.test(mark) ? `${parseInt(mark) + 1}.` : mark;
		return { next: indent + next + space };
	});
	if (nexts.some((n) => !n)) return null;
	let i = 0;
	return {
		...state.changeByRange((r) => {
			const n = nexts[i++]!;
			if ('end' in n) return { changes: n.end, range: EditorSelection.cursor(n.end.from) };
			const insert = `\n${n.next}`;
			return {
				changes: { from: r.from, to: r.to, insert },
				range: EditorSelection.cursor(r.from + insert.length)
			};
		}),
		userEvent: 'input',
		scrollIntoView: true
	};
}
