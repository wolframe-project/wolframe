// Look of the source editor: the app's tokens, and Commonplace's muted code colours.
import { EditorView } from '@codemirror/view';

const mono = "ui-monospace, SFMono-Regular, Menlo, 'JetBrains Mono', monospace";
const hue = (h: number) => ({ color: `oklch(var(--code-l) 0.11 ${h})` });
const quiet = { color: 'var(--muted-foreground)' };
const popup = {
	border: 'none',
	borderRadius: '9px',
	background: 'var(--popover)',
	color: 'var(--popover-foreground)',
	boxShadow: '0 0 0 1px var(--border), 0 8px 24px rgb(0 0 0 / 0.14)'
};

export const theme = EditorView.theme({
	'&': { height: '100%', fontSize: '13px', color: 'var(--foreground)' },
	'&.cm-focused': { outline: 'none' },
	'.cm-scroller': { fontFamily: mono, lineHeight: '1.65', overflow: 'auto' },
	'.cm-content': { padding: '14px 0 40vh', caretColor: 'var(--foreground)' },
	'.cm-line': { padding: '0 20px 0 0' },
	'.cm-cursor': { borderLeftColor: 'var(--foreground)', borderLeftWidth: '1.5px' },
	'.cm-gutters': { background: 'transparent', border: 'none', color: 'var(--muted-foreground)' },
	'.cm-lineNumbers .cm-gutterElement': {
		minWidth: '50px',
		padding: '0 16px 0 0',
		fontSize: '12px',
		lineHeight: '21.45px',
		opacity: '0.75'
	},
	'.cm-activeLine': {
		background: 'color-mix(in srgb, var(--foreground) 4%, transparent)',
		borderRadius: '3px'
	},
	'.cm-activeLineGutter': { background: 'transparent' },
	'&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground':
		{ background: 'color-mix(in srgb, var(--foreground) 14%, transparent)' },
	'&.cm-focused .cm-matchingBracket': {
		background: 'color-mix(in srgb, var(--foreground) 12%, transparent)'
	},
	'&.cm-focused .cm-nonmatchingBracket': { background: 'transparent' },
	'.cm-foldPlaceholder': { background: 'var(--muted)', border: 'none', ...quiet, padding: '0 6px' },

	'.typ-key': hue(300),
	'.typ-str': hue(150),
	'.typ-num': hue(55),
	'.typ-func, .typ-pol': hue(250),
	'.typ-label, .typ-ref, .typ-escape, .typ-link': hue(200),
	'.typ-heading, .typ-strong, .typ-term': { fontWeight: '700' },
	'.typ-emph': { fontStyle: 'italic' },
	'.typ-comment': { ...quiet, fontStyle: 'italic' },
	'.typ-punct, .typ-marker, .typ-math-delim': quiet,

	// others: a thin line, and their name for a moment after it moved (or under the pointer)
	'.cm-ySelectionCaret': { borderRight: 'none', borderLeftWidth: '2px', margin: '0 -1px' },
	'.cm-ySelectionCaretDot': { display: 'none' },
	'.cm-ySelectionInfo': {
		top: 'auto',
		bottom: '100%',
		left: '-2px',
		padding: '0 5px',
		borderRadius: '4px 4px 4px 0',
		color: 'var(--background)',
		font: "500 11px/17px 'Inter Variable', sans-serif",
		transition: 'none',
		pointerEvents: 'none',
		animation: 'name 2.5s'
	},

	'.cm-problem': {
		textDecoration: 'underline wavy var(--destructive) 1px',
		textUnderlineOffset: '4px'
	},
	'.cm-problem-warning': { textDecorationColor: 'var(--muted-foreground)' },

	'.cm-panels': { background: 'transparent', color: 'inherit' },
	'.cm-panels-top': { borderBottom: '1px solid var(--border)' },
	'.cm-searchMatch': {
		background: 'color-mix(in srgb, var(--foreground) 14%, transparent)',
		borderRadius: '2px'
	},
	'.cm-searchMatch-selected': {
		background: 'color-mix(in srgb, var(--foreground) 30%, transparent)'
	},

	'.cm-tooltip': { ...popup, fontFamily: 'var(--font-sans)', fontSize: '13px' },
	'.cm-tip': { maxWidth: '420px', padding: '8px 12px', whiteSpace: 'pre-wrap', lineHeight: '1.5' },
	'.cm-tip-code': { fontFamily: mono, fontSize: '12px' },
	'.cm-tooltip.cm-tooltip-autocomplete > ul': {
		fontFamily: mono,
		fontSize: '12.5px',
		padding: '4px',
		maxHeight: '290px',
		minWidth: '260px',
		maxWidth: 'min(460px, 90vw)'
	},
	'.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
		display: 'flex',
		alignItems: 'center',
		gap: '10px',
		height: '30px',
		padding: '0 9px',
		borderRadius: '6px'
	},
	'.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
		background: 'var(--muted)',
		color: 'var(--foreground)'
	},
	'.cm-completionMatchedText': { textDecoration: 'none', fontWeight: '700' },
	'.cm-completionDetail': {
		marginLeft: 'auto',
		fontStyle: 'normal',
		fontFamily: 'var(--font-sans)',
		fontSize: '12px',
		overflow: 'hidden',
		textOverflow: 'ellipsis',
		...quiet
	}
});
