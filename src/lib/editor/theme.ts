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
	'.typ-comment [class*="typ-"]': { fontStyle: 'normal' },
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

	'.cm-colour': {
		display: 'inline-block',
		width: '11px',
		height: '11px',
		marginRight: '5px',
		borderRadius: '3px',
		verticalAlign: '-1px',
		boxShadow: 'inset 0 0 0 1px color-mix(in srgb, var(--foreground) 28%, transparent)'
	},
	'.cm-colour-on': { outline: '2px solid var(--ring)', outlineOffset: '1px' },

	'.cm-misspelt': {
		textDecoration: 'underline wavy oklch(0.62 0.14 250) 1px',
		textUnderlineOffset: '4px'
	},
	'.cm-found': {
		background: 'color-mix(in srgb, oklch(0.8 0.15 85) 45%, transparent)',
		borderRadius: '2px'
	},
	'.cm-named': {
		background: 'color-mix(in srgb, var(--foreground) 12%, transparent)',
		borderRadius: '3px'
	},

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

	'.cm-doc': {
		width: '480px',
		maxWidth: '90vw',
		maxHeight: '360px',
		overflow: 'auto',
		overscrollBehavior: 'contain',
		lineHeight: '1.5'
	},
	'.cm-doc-sig': {
		padding: '10px 14px',
		borderBottom: '1px solid var(--border)',
		font: `12.5px/1.6 ${mono}`,
		overflowWrap: 'anywhere'
	},
	'.cm-doc-sig:last-child': { borderBottom: 'none' },
	'.cm-doc-text': {
		padding: '10px 14px 12px',
		display: 'flex',
		flexDirection: 'column',
		gap: '8px',
		overflowWrap: 'anywhere'
	},
	'.cm-doc-item': { paddingLeft: '14px', position: 'relative' },
	'.cm-doc-item::before': { content: '"–"', position: 'absolute', left: '0' },
	'.cm-doc code, .cm-hint code': {
		font: `12px ${mono}`,
		background: 'var(--muted)',
		borderRadius: '4px',
		padding: '1px 4px'
	},
	'.cm-doc button code': { font: 'inherit', background: 'none', padding: '0' },
	'.cm-doc pre': {
		padding: '8px 10px',
		borderRadius: '7px',
		background: 'var(--muted)',
		font: `12px/1.6 ${mono}`,
		whiteSpace: 'pre-wrap'
	},
	'.cm-doc h4': { marginTop: '4px', fontSize: '12px', fontWeight: '600', ...quiet },
	'.cm-doc a, .cm-doc button': {
		textDecoration: 'underline',
		textUnderlineOffset: '2px',
		cursor: 'pointer'
	},
	'.cm-doc-params': {
		display: 'grid',
		gridTemplateColumns: '104px minmax(0, 1fr)',
		gap: '5px 12px'
	},
	'.cm-doc-params > b': { font: `500 12px/19.5px ${mono}` },
	'.cm-doc small': { display: 'block', font: `11.5px/1.5 ${mono}`, ...quiet },
	'.cm-doc-foot': {
		padding: '8px 14px',
		borderTop: '1px solid var(--border)',
		fontSize: '12.5px',
		...quiet
	},
	'.cm-hint': { maxWidth: 'min(480px, 90vw)', lineHeight: '1.5' },
	'.cm-hint .cm-doc-sig': { padding: '8px 12px', ...quiet },
	'.cm-hint .cm-doc-sig b': {
		color: 'var(--foreground)',
		fontWeight: '700',
		textDecoration: 'underline',
		textUnderlineOffset: '3px'
	},
	'.cm-hint-text': { padding: '7px 12px 9px' },
	'.cm-hint-text > p': { display: 'inline' },
	'.cm-hint-text small': { marginLeft: '6px', fontSize: '12.5px', ...quiet },
	'.cm-fix': { width: '400px', maxWidth: '90vw', overflow: 'hidden', outline: 'none' },
	'.cm-fix-text': {
		display: 'grid',
		gridTemplateColumns: '14px minmax(0, 1fr)',
		columnGap: '8px',
		padding: '10px 13px 9px',
		lineHeight: '1.5',
		overflowWrap: 'anywhere'
	},
	'.cm-fix svg': {
		width: '14px',
		height: '14px',
		marginTop: '3px',
		fill: 'none',
		stroke: 'var(--muted-foreground)',
		strokeWidth: '2',
		strokeLinecap: 'round',
		strokeLinejoin: 'round',
		flex: 'none'
	},
	'.cm-fix .cm-fix-error': { stroke: 'var(--destructive)' },
	'.cm-fix small': { gridColumn: '2', marginTop: '2px', fontSize: '12.5px', ...quiet },
	'.cm-fix code': { font: `12px ${mono}` },
	'.cm-fix-all': { padding: '5px', borderTop: '1px solid var(--border)' },
	'.cm-fix-all button': {
		display: 'flex',
		alignItems: 'center',
		gap: '9px',
		width: '100%',
		minHeight: '32px',
		padding: '0 10px',
		borderRadius: '7px',
		textAlign: 'left'
	},
	'.cm-fix-all svg': { marginTop: '0' },
	'.cm-fix-all button:hover, .cm-fix-all button:focus': {
		background: 'var(--muted)',
		outline: 'none'
	},
	'.cm-name': { padding: '10px 12px', width: '330px', display: 'grid', gap: '7px' },
	'.cm-name input': {
		display: 'block',
		width: '100%',
		height: '32px',
		marginTop: '7px',
		padding: '0 10px',
		borderRadius: '7px',
		background: 'var(--muted)',
		boxShadow: '0 0 0 2px var(--ring)',
		outline: 'none'
	},
	'.cm-name small': { fontSize: '12px', ...quiet },
	'.cm-dropCursor': { borderLeft: '1.5px dashed var(--foreground)' },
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
