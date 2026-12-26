// Marks in the text that are set from outside.
import { StateEffect, StateField, type Range } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';

/** They move along with the text until the next ones come. */
export function marks() {
	const set = StateEffect.define<DecorationSet>();
	const field = StateField.define<DecorationSet>({
		create: () => Decoration.none,
		update(now, tr) {
			now = now.map(tr.changes);
			for (const e of tr.effects) if (e.is(set)) now = e.value;
			return now;
		},
		provide: (f) => EditorView.decorations.from(f)
	});
	return { set, field };
}

/** Marks of these ranges; those outside the text are cut off. `grows`: what is typed at the end gets
 *  the mark too. */
export function ranges(
	length: number,
	/** `what` can be read from the mark again (`spec.what`). */
	all: { from: number; to: number; class: string; what?: unknown }[],
	grows = true
) {
	const out: Range<Decoration>[] = [];
	for (const { from, to, class: name, what } of all)
		if (from < Math.min(to, length))
			out.push(
				Decoration.mark({ class: name, inclusiveEnd: grows, what }).range(
					from,
					Math.min(to, length)
				)
			);
	return Decoration.set(out, true);
}
