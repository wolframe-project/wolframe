// CodeMirror on a file's `Y.Text`.
import { closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, codeFolding, foldKeymap, indentUnit } from '@codemirror/language';
import { EditorState, type Extension } from '@codemirror/state';
import {
	drawSelection,
	EditorView,
	highlightActiveLine,
	keymap,
	lineNumbers,
	rectangularSelection
} from '@codemirror/view';
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next';
import type * as Y from 'yjs';
import type { Here } from '../here.ts';
import { find } from './find.ts';
import { theme } from './theme.ts';

export const stateFor = (
	text: Y.Text,
	undoManager: Y.UndoManager,
	here: Here,
	{
		readOnly = false,
		reveal,
		extra = []
	}: { readOnly?: boolean; reveal: (pos: number) => void; extra?: Extension }
) =>
	EditorState.create({
		doc: text.toString(),
		extensions: [
			// positions have to be the same as in the `Y.Text`, whatever is in there
			EditorState.lineSeparator.of('\n'),
			EditorView.clipboardInputFilter.of((s) => s.replace(/\r\n?/g, '\n')),
			EditorState.readOnly.of(readOnly),
			lineNumbers(),
			drawSelection(),
			// (Ctrl/Cmd+click goes to the definition)
			EditorState.allowMultipleSelections.of(true),
			EditorView.clickAddsSelectionRange.of((e) => e.altKey),
			rectangularSelection(),
			find,
			highlightActiveLine(),
			bracketMatching(),
			codeFolding(),
			closeBrackets(),
			indentUnit.of('  '),
			EditorView.lineWrapping,
			EditorView.contentAttributes.of({ 'aria-label': 'Source', spellcheck: 'false' }),
			keymap.of([
				{
					key: 'Mod-j',
					run: (view) => (reveal(view.state.selection.main.head), true)
				},
				...closeBracketsKeymap,
				...completionKeymap,
				...yUndoManagerKeymap,
				...foldKeymap,
				...defaultKeymap,
				indentWithTab
			]),
			theme,
			yCollab(text, here, { undoManager }),
			// after yCollab: its questions are about a text the compiler has by then
			extra
		]
	});
