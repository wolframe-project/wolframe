// The source of an earlier version, with what changed in it marked. Can only be read.
import { codeFolding, foldKeymap } from '@codemirror/language';
import { EditorState, type Extension, type Range, type Text } from '@codemirror/state';
import {
	Decoration,
	drawSelection,
	EditorView,
	GutterMarker,
	keymap,
	lineNumbers,
	lineNumberWidgetMarker,
	WidgetType
} from '@codemirror/view';
import type { TextChange } from './diff.ts';
import { find } from './find.ts';
import { theme } from './theme.ts';

class Gone extends WidgetType {
	constructor(
		readonly text: string,
		readonly lines: boolean
	) {
		super();
	}
	override eq(o: Gone) {
		return o.text === this.text && o.lines === this.lines;
	}
	override toDOM() {
		const del = document.createElement('del');
		del.textContent = this.lines ? this.text.replace(/\n$/, '') : this.text;
		if (!this.lines) return del;
		const box = document.createElement('div');
		box.className = 'cm-gone';
		box.append(del);
		return box;
	}
}
const minus = new (class extends GutterMarker {
	override elementClass = 'cm-minus';
	override toDOM() {
		return document.createTextNode('−');
	}
})();

function marks(doc: Text, changes: TextChange[]) {
	const out: Range<Decoration>[] = [];
	for (const { from, to, gone, lines } of changes) {
		if (gone)
			out.push(
				Decoration.widget({ widget: new Gone(gone, lines), block: lines, side: -1 }).range(from)
			);
		if (from === to) continue;
		out.push(Decoration.mark({ tagName: 'ins' }).range(from, to));
		for (let line = doc.lineAt(from); ; line = doc.line(line.number + 1)) {
			if (line.length && line.from >= from && line.to <= to)
				out.push(Decoration.line({ class: 'cm-came' }).range(line.from));
			if (line.to >= to || line.number === doc.lines) break;
		}
	}
	return Decoration.set(out, true);
}

const add = (part: number) => `color-mix(in srgb, var(--add) ${part}%, transparent)`;
const del = (part: number) => `color-mix(in srgb, var(--del) ${part}%, transparent)`;
const look = EditorView.theme({
	'& ins': {
		background: add(15),
		textDecoration: 'underline 1.5px var(--add)',
		textUnderlineOffset: '3px'
	},
	'& del': {
		background: del(12),
		color: 'var(--muted-foreground)',
		textDecoration: 'line-through var(--del)',
		whiteSpace: 'pre-wrap'
	},
	'.cm-came': { background: add(7) },
	'.cm-gone': { background: del(7), padding: '0 20px 0 0' },
	'.cm-lineNumbers .cm-minus': { color: 'var(--del)', opacity: '1' }
});

export function changesState({
	text,
	changes,
	gone = false,
	reveal,
	extra = []
}: {
	text: string;
	changes: TextChange[];
	/** The file was deleted: there is only what it was. */
	gone?: boolean;
	reveal: (pos: number) => void;
	extra?: Extension;
}) {
	const state = EditorState.create({
		doc: text,
		extensions: EditorState.lineSeparator.of('\n')
	});
	return EditorState.create({
		doc: state.doc,
		extensions: [
			EditorState.lineSeparator.of('\n'),
			EditorState.readOnly.of(true),
			lineNumbers(gone ? { formatNumber: () => '' } : {}),
			drawSelection(),
			find,
			codeFolding(),
			EditorView.lineWrapping,
			EditorView.contentAttributes.of({
				'aria-label': 'Source of this version',
				spellcheck: 'false'
			}),
			keymap.of([
				{ key: 'Mod-j', run: (view) => (reveal(view.state.selection.main.head), true) },
				...foldKeymap
			]),
			theme,
			EditorView.decorations.of(marks(state.doc, changes)),
			// (the only widgets between lines are the deleted ones)
			lineNumberWidgetMarker.of(() => minus),
			look,
			extra
		]
	});
}
