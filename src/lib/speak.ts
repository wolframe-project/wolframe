// Notes for the speaker, as they are written in a document.
import type { EditorState } from '@codemirror/state';
import type * as Y from 'yjs';
import { files } from './project.ts';

/** Touying has a function for it; its themes that come from elsewhere take the other way too. */
export const isTouying = (doc: Y.Doc) =>
	files(doc).some((f) => f.text && /@preview\/touying:/.test(f.text.toString()));
/** An example of one. */
export const noteIn = (doc: Y.Doc) =>
	isTouying(doc) ? '#speaker-note[Ask first …]' : '#metadata("Ask first …") <speaker-note>';

/** A new one on a line of its own below the cursor's; `at`: where one goes on writing. `code`: the
 *  cursor stands in code, where no `#` is needed. */
export function newNote(state: EditorState, touying: boolean, code = false) {
	const line = state.doc.lineAt(state.selection.main.head);
	const indent = /^\s*/.exec(line.text)![0];
	const hash = code ? '' : '#';
	const [before, after] = touying
		? [`${hash}speaker-note[`, ']']
		: [`${hash}metadata("`, '") <speaker-note>'];
	const lead = line.text.trim() ? `\n${indent}` : '';
	return {
		edit: { from: line.to, to: line.to, insert: lead + before + after },
		at: line.to + lead.length + before.length
	};
}
