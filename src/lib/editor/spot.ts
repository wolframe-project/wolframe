// A place in the shared text: it stays right whatever is written meanwhile, by anybody.
import * as Y from 'yjs';

export type Spot = { from: Y.RelativePosition; to: Y.RelativePosition };

export const spotAt = (text: Y.Text, from: number, to = from): Spot => ({
	// (what is typed on after a paste comes after it)
	from: Y.createRelativePositionFromTypeIndex(text, from, from === to ? -1 : 0),
	to: Y.createRelativePositionFromTypeIndex(text, to, -1)
});
export function placeOf(doc: Y.Doc, { from, to }: Spot) {
	const at = (p: Y.RelativePosition) =>
		Y.createAbsolutePositionFromRelativePosition(p, doc)?.index ?? 0;
	return { from: at(from), to: Math.max(at(from), at(to)) };
}
