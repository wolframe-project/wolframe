// Tidies the source: a file, or what is selected.
import { toast } from 'svelte-sonner';
import { edits } from '../edits.ts';
import type { Workspace } from '../workspace.svelte.ts';

export const FORMAT_KEYS = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '')
	? '⇧⌥F'
	: 'Shift+Alt+F';
const say = (text: string, action?: { label: string; onClick: () => void }) =>
	toast(text, { id: 'format', action });

/** `whole`: the file, whatever is selected. */
export async function format(ws: Workspace, whole = false) {
	const { file, view, compiler } = ws;
	if (!file?.text || !file.path.endsWith('.typ') || !view || !compiler || ws.readOnly) return;
	const path = '/' + file.path;
	const done = await compiler.steady(() => {
		const { from, to } = view.state.selection.main;
		return whole ? compiler.format(path, 0, 0) : compiler.format(path, from, to);
	});
	if (!done || ws.file?.text !== file.text || ws.readOnly) return;
	if (done === 'same') return void say('Already tidy');
	if ('error' in done) {
		const { from } = done.error;
		const line = view.state.doc.lineAt(Math.min(from, view.state.doc.length)).number;
		return void say(`Not formatted, there is an error in line ${line}`, {
			label: 'Show',
			onClick: () => ws.goto(path, from)
		});
	}
	const { from, to, text } = done.change;
	ws.change(edits(view.state.sliceDoc(from, to), text, from), 'format');
}
