// From one text to another in small steps, so that cursors in the rest stay where they are.
import { diff } from '@codemirror/merge';

export type Edit = { from: number; to: number; insert: string };

/** Half an emoji can't be cut off: Yjs would replace the rest. */
const inside = (s: string, i: number) =>
	/[\uD800-\uDBFF]/.test(s[i - 1] ?? '') && /[\uDC00-\uDFFF]/.test(s[i] ?? '');

/** What differs, in order; all places are those of `a`, which begins at `at`. */
export function edits(a: string, b: string, at = 0): Edit[] {
	const out: Edit[] = [];
	let end = a.length + 1;
	for (const c of [...diff(a, b, { scanLimit: 500, timeout: 300 })].reverse()) {
		let { fromA, toA, fromB, toB } = c;
		if (inside(a, fromA) || inside(b, fromB)) {
			fromA--;
			fromB--;
		}
		if (inside(a, toA) || inside(b, toB)) {
			toA++;
			toB++;
		}
		toA = Math.min(toA, end);
		out.push({ from: at + fromA, to: at + toA, insert: b.slice(fromB, toB) });
		end = fromA;
	}
	return out.reverse();
}

/** The one range in which they differ. */
function span(a: string, b: string) {
	let from = 0;
	while (from < a.length && a[from] === b[from]) from++;
	let same = 0;
	while (same < Math.min(a.length, b.length) - from && a.at(-1 - same) === b.at(-1 - same)) same++;
	if (inside(a, from) || inside(b, from)) from--;
	if (inside(a, a.length - same) || inside(b, b.length - same)) same--;
	return { from, to: a.length - same, insert: b.slice(from, b.length - same) };
}
/** Two people have changed `base`: nothing that was written gets lost. */
export function merge(base: string, mine: string, theirs: string): string {
	if (mine === base) return theirs;
	if (theirs === base || theirs === mine) return mine;
	const [m, t] = [span(base, mine), span(base, theirs)];
	const put = (e: Edit, s: string) => s.slice(0, e.from) + e.insert + s.slice(e.to);
	if (m.to < t.from || (m.to === t.from && m.from < t.from)) return put(m, put(t, base));
	if (t.to <= m.from) return put(t, put(m, base));
	const [from, to] = [Math.min(m.from, t.from), Math.max(m.to, t.to)];
	return put({ from, to, insert: t.insert + m.insert }, base);
}
/** Where a cursor stands when the text around it has changed. */
export function moved(old: string, now: string, pos: number): number {
	const { from, to, insert } = span(old, now);
	if (pos <= from) return pos;
	return pos >= to ? pos + now.length - old.length : from + insert.length;
}
