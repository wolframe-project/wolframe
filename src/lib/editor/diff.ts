// What changed between two texts, as it is shown to people.
import { presentableDiff } from '@codemirror/merge';

export type TextChange = {
	/** What came: this range of the new text (empty: nothing). */
	from: number;
	to: number;
	/** What was there before. */
	gone: string;
	/** `gone` is whole lines, which stood before the line that begins at `from`. */
	lines: boolean;
};

/** Half an emoji. */
const inside = (s: string, i: number) =>
	/[\uD800-\uDBFF]/.test(s[i - 1] ?? '') && /[\uDC00-\uDFFF]/.test(s[i] ?? '');

type Range = { fromA: number; toA: number; fromB: number; toB: number };

/** Changes that replace more than one line, as whole lines: the old ones, then the new ones. */
function wholeLines(a: string, b: string, all: Range[]): Range[] {
	const out: Range[] = [];
	for (let i = 0; i < all.length; i++) {
		let c = all[i];
		if (c.fromB === c.toB || !a.slice(c.fromA, c.toA).includes('\n')) {
			out.push(c);
			continue;
		}
		// what is left and right of it on its lines is the same in both, or belongs to a neighbour
		for (;;) {
			const back = c.fromB - (b.lastIndexOf('\n', c.fromB - 1) + 1);
			const backA = c.fromA - (a.lastIndexOf('\n', c.fromA - 1) + 1);
			const by = c.fromB && c.fromA ? Math.min(back, backA) : 0;
			const last = out.at(-1);
			if (!last || last.toB < c.fromB - by || (!by && last.toB < c.fromB)) {
				c = { ...c, fromA: c.fromA - by, fromB: c.fromB - by };
				break;
			}
			out.pop();
			c = { ...c, fromA: last.fromA, fromB: last.fromB };
		}
		for (;;) {
			const right = (s: string, at: number) => {
				if (s[at - 1] === '\n') return 0;
				const end = s.indexOf('\n', at);
				return (end < 0 ? s.length : end + 1) - at;
			};
			const by = Math.min(right(a, c.toA), right(b, c.toB));
			const next = all[i + 1];
			if (!next || next.fromB > c.toB + by || (!by && next.fromB > c.toB)) {
				c = { ...c, toA: c.toA + by, toB: c.toB + by };
				break;
			}
			i++;
			c = { ...c, toA: next.toA, toB: next.toB };
		}
		out.push(c);
	}
	return out;
}

export function changesIn(a: string, b: string): TextChange[] {
	const out: Range[] = [];
	for (const c of presentableDiff(a, b, { scanLimit: 1000, timeout: 500 })) {
		let { fromA, toA, fromB, toB } = c;
		if (inside(a, fromA) || inside(b, fromB)) {
			fromA--;
			fromB--;
		}
		if (inside(a, toA) || inside(b, toB)) {
			toA++;
			toB++;
		}
		// "⏎line" taken from the end of a line is the same as "line⏎" from the next one's start
		const starts = (i: number) => i === 0 || a[i - 1] === '\n';
		if (fromB === toB)
			while (a[fromA] === '\n' && a[toA] === '\n' && !(starts(fromA) && a[toA - 1] === '\n')) {
				fromA++;
				toA++;
				fromB++;
				toB++;
			}
		const last = out.at(-1);
		if (last && (fromA < last.toA || fromB < last.toB)) {
			// (moving it made it touch the one before)
			const over = Math.max(last.toA - fromA, last.toB - fromB);
			fromA += over;
			fromB += over;
		}
		out.push({ fromA, toA: Math.max(fromA, toA), fromB, toB: Math.max(fromB, toB) });
	}
	return wholeLines(a, b, out).map(({ fromA, toA, fromB, toB }) => {
		const gone = a.slice(fromA, toA);
		const begins = fromB === 0 || b[fromB - 1] === '\n';
		return { from: fromB, to: toB, gone, lines: begins && gone.endsWith('\n') };
	});
}
