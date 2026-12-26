// Changes in several files that are undone as one.
import * as Y from 'yjs';

/** `undo` takes back only that, whatever was written since; `forget` if nobody will ask. */
export type Undo = { undo: () => void; forget: () => void };

/** Runs it as one step. */
export function undoable(doc: Y.Doc, run: () => void): Undo {
	const mine = {};
	const undo = new Y.UndoManager([doc.getMap('files'), doc.getMap('words')], {
		trackedOrigins: new Set([mine]),
		captureTimeout: 0
	});
	doc.transact(run, mine);
	return {
		undo() {
			undo.undo();
			undo.destroy();
		},
		forget: () => undo.destroy()
	};
}
/** What has to be there first, a new file for example, and is only taken back if afterwards it is
 *  `unused`: others may have written in it. */
export type Ground = { run: () => void; unused: () => boolean };
function grounded(doc: Y.Doc, run: () => void, ground: Ground): Undo {
	const first = undoable(doc, ground.run);
	const then = undoable(doc, run);
	return {
		undo() {
			then.undo();
			if (ground.unused()) first.undo();
			else first.forget();
		},
		forget: () => (then.forget(), first.forget())
	};
}

type Step = Undo & {
	says: string;
	/** How many undo steps each file had. */
	typed: Map<string, number>;
};
const MOST = 50;

/** The steps, in their order with what was typed: the last thing done is taken back first. */
export class Steps {
	#all: Step[] = [];
	constructor(
		readonly doc: Y.Doc,
		/** The undo steps of each file that was opened. */
		readonly typed: ReadonlyMap<string, Y.UndoManager>
	) {}

	add(run: () => void, says = '', ground?: Ground) {
		const typed = new Map<string, number>();
		for (const [id, u] of this.typed) {
			u.stopCapturing(); // what is typed from now on is another step
			typed.set(id, u.undoStack.length);
		}
		const step = ground ? grounded(this.doc, run, ground) : undoable(this.doc, run);
		this.#all.push({ ...step, says, typed });
		if (this.#all.length > MOST) this.#all.shift()!.forget();
	}
	/** Whether the last step comes before whatever was typed in this file. */
	next(file: string): boolean {
		const last = this.#all.at(-1);
		return !!last && (this.typed.get(file)?.undoStack.length ?? 0) <= (last.typed.get(file) ?? 0);
	}
	/** Takes back the last one, and says what it was. */
	back(): string | null {
		const last = this.#all.pop();
		last?.undo();
		return last ? last.says : null;
	}
}
