// What the help in the editor says: everything that can't be seen at once, with its keys. A new
// feature needs an entry here; `tests/help.test.ts` compares the keys with those in the README.
import { find, type Found } from './find.ts';
import { keyText } from './keys.ts';

export type Entry = {
	group: Group;
	title: string;
	/** What it does and how; `…` is code. */
	text: string;
	/** Instead of it for who can only read. */
	read?: string;
	/** As in `keyText()`: "Mod" is Cmd on a Mac, Ctrl elsewhere. */
	keys?: string[];
	/** Only of use to who can write. */
	write?: true;
	/** Other words somebody may look for. */
	also?: string;
};
export const GROUPS = [
	'Getting around',
	'Writing',
	'Errors and tidying',
	'Tables and colours',
	'Long documents',
	'Slides',
	'Together, and earlier versions',
	'Files and packages'
] as const;
export type Group = (typeof GROUPS)[number];

export const HELP: Entry[] = [
	{
		group: 'Getting around',
		title: 'Quick open',
		text: 'Files, headings and nearly everything the menus can do, found by a few letters.',
		keys: ['Mod+P'],
		also: 'commands search switch jump'
	},
	{
		group: 'Getting around',
		title: 'From the text to the pages and back',
		text: 'Shows the place of the cursor in the pages. A click on a page goes to its place in the text.',
		keys: ['Mod+J'],
		also: 'preview jump sync'
	},
	{
		group: 'Getting around',
		title: 'The pages follow you',
		text: 'The round button at the end of the zoom bar keeps the place you write at in view.',
		also: 'follow the cursor preview scroll'
	},
	{
		group: 'Getting around',
		title: 'To where something is defined',
		text: 'On a label, a function or a variable in the source, also in other files and your own packages.',
		keys: ['Mod+click'],
		also: 'definition go to reference'
	},
	{
		group: 'Getting around',
		title: 'What a function does',
		text: 'Rest the pointer on it: its documentation and parameters, for Typst’s functions and your own.',
		also: 'documentation hover docs'
	},
	{
		group: 'Getting around',
		title: 'Tabs that stay',
		text: 'A tab in italics gives way to the next file you open. Write in it or double-click it, and it stays.',
		also: 'files open close'
	},
	{
		group: 'Writing',
		title: 'Bold and italic',
		text: 'For what is selected or the word at the cursor. The same keys take it away again.',
		keys: ['Mod+B', 'Mod+I'],
		write: true,
		also: 'format emphasis strong'
	},
	{
		group: 'Writing',
		title: 'The parameters of a call',
		text: 'They come by themselves after `(` and `,`. With the keys they come back.',
		keys: ['Mod+Shift+Space'],
		write: true,
		also: 'arguments hint function'
	},
	{
		group: 'Writing',
		title: 'One more cursor at the same word',
		text: 'Press it again for the next place, then write in all of them at once.',
		keys: ['Mod+D'],
		write: true,
		also: 'multicursor several selections'
	},
	{
		group: 'Writing',
		title: 'Cursors above, below or anywhere',
		text: 'Dragging with Alt marks a column.',
		keys: ['Mod+Alt+↑/↓', 'Alt+click, drag'],
		write: true,
		also: 'multicursor several block'
	},
	{
		group: 'Writing',
		title: 'Pasting pictures, tables and addresses',
		text: 'A picture becomes a file and an `#image`, cells from a spreadsheet a `#table`, an address over selected text a link. With Shift it is pasted as plain text.',
		write: true,
		also: 'clipboard screenshot excel link drop'
	},
	{
		group: 'Writing',
		title: 'Lists that go on',
		text: 'Enter in a list or in `///` lines starts the next one; on an empty one it ends the list.',
		keys: ['Enter'],
		write: true,
		also: 'bullet numbered'
	},
	{
		group: 'Writing',
		title: 'Documentation of your own functions',
		text: 'Type `///` above a function: Wolframe offers to write the lines for all its parameters.',
		write: true,
		also: 'tidy comments'
	},
	{
		group: 'Writing',
		title: 'Finding in this file',
		text: 'And replacing. Regular expressions and matching upper and lower case can be switched on.',
		read: 'Regular expressions and matching upper and lower case can be switched on.',
		keys: ['Mod+F'],
		also: 'search'
	},
	{
		group: 'Errors and tidying',
		title: 'Repairing an error',
		text: 'With the cursor or the pointer at the underlined place. “Fix” in the list below the text does the same. Nothing is changed without a click.',
		keys: ['Mod+.'],
		write: true,
		also: 'fix problem warning quick'
	},
	{
		group: 'Errors and tidying',
		title: 'The right click',
		text: 'On a marked word, an error or a table it shows what can be done there. With Shift the browser’s own menu comes.',
		keys: ['Right click'],
		write: true,
		also: 'context menu'
	},
	{
		group: 'Errors and tidying',
		title: 'Tidying the source',
		text: 'What is selected, otherwise the whole file. The pages stay as they are.',
		keys: ['Shift+Alt+F'],
		write: true,
		also: 'format typstyle indent'
	},
	{
		group: 'Errors and tidying',
		title: 'Spelling',
		text: 'German and English, by `#set text(lang: "de")`. A right click on a marked word has suggestions and adds words of your own; the ⋯ menu switches it off.',
		write: true,
		also: 'dictionary words mistakes language'
	},
	{
		group: 'Tables and colours',
		title: 'A window for tables',
		text: 'A right click in a table and “Edit table…” shows every cell in its place: add, move and merge rows and columns, paste from a spreadsheet.',
		write: true,
		also: 'edit cells excel grid'
	},
	{
		group: 'Tables and colours',
		title: 'A new table',
		text: 'Quick open, then “Insert a table…”: choose the size, and the same window opens.',
		write: true,
		also: 'insert create'
	},
	{
		group: 'Tables and colours',
		title: 'Picking a colour',
		text: 'Every colour in the code has a small square before it. A click on it opens a field to choose another one.',
		write: true,
		also: 'color rgb hex picker'
	},
	{
		group: 'Long documents',
		title: 'Outline and number of words',
		text: 'Below the files, through all included files. With a selection it says how many words are selected.',
		also: 'headings count chapters'
	},
	{
		group: 'Long documents',
		title: 'Finding in all files',
		text: 'And replacing: one undo takes all of it back.',
		read: 'Every line with it, whichever file it is in. A click goes there.',
		keys: ['Mod+Shift+F'],
		also: 'search everywhere'
	},
	{
		group: 'Long documents',
		title: 'Another name, everywhere',
		text: 'For a label, a function, a variable or a source, in all files at once.',
		keys: ['F2'],
		write: true,
		also: 'rename refactor'
	},
	{
		group: 'Long documents',
		title: 'Citing',
		text: 'Offers what the document has, and “Find a source…”: by author, title or DOI. A new one goes into your `.bib` file.',
		keys: ['@'],
		write: true,
		also: 'bibliography reference cite crossref doi'
	},
	{
		group: 'Slides',
		title: 'Presenting',
		text: '“Present” at the top, or in the ⋯ menu, opens a window for you with the next step, your notes and the time. “Open the slides” there opens the one for the projector. The slides stay as they were at the start, whoever goes on writing.',
		also: 'talk presentation projector full screen touying polylux'
	},
	{
		group: 'Slides',
		title: 'Keys during a talk',
		text: 'Arrows, Space or a clicker go on and back, with Shift past the steps of a slide. A number and Enter goes to that slide, `O` shows all of them, `B` makes the projector black. They do the same in both windows.',
		also: 'overview jump next previous clicker presenter remote'
	},
	{
		group: 'Slides',
		title: 'Pointer, pen and magnifier',
		text: '`L`, `D` and `M`, then the mouse on the slide; Escape puts it away. A drawing stays with its slide until the talk ends, and never gets into the document.',
		also: 'laser draw annotate zoom enlarge'
	},
	{
		group: 'Slides',
		title: 'Notes for yourself',
		text: '“Insert a speaker note” in quick open writes one: `#speaker-note[…]` with Touying, `#metadata("…") <speaker-note>` everywhere else. Leave `show-notes-on-second-screen` of Touying off, it prints them beside the slide.',
		write: true,
		also: 'speaker presenter pdfpc'
	},
	{
		group: 'Slides',
		title: 'How long each slide took',
		text: '“End” shows it, beside your last talk or the average of all. Only you can see your talks.',
		also: 'time timer rehearse statistics duration'
	},
	{
		group: 'Together, and earlier versions',
		title: 'Writing together',
		text: '“Share…” shows who has the document. Its owner, or an admin of its team, adds people there by the name they sign in with. You see their cursors, and a dot at the file they are in.',
		also: 'collaborate team people'
	},
	{
		group: 'Together, and earlier versions',
		title: 'Earlier versions',
		text: '⋯ and “History”: who changed what, how the pages looked, and a way back, also for a single file.',
		write: true,
		also: 'undo restore bring back'
	},
	{
		group: 'Together, and earlier versions',
		title: 'Without a connection',
		text: 'Go on writing. Everything is kept in this browser and sent as soon as the server answers.',
		write: true,
		also: 'offline save saved signed out'
	},
	{
		group: 'Together, and earlier versions',
		title: 'Your own repository, with Git',
		text: '⋯ and “Git…” connects a document you own with GitHub, GitLab or another server. Then commit, push and pull by hand; a dot at the button says that something isn’t there yet.',
		write: true,
		also: 'backup github gitlab commit push pull sync conflict'
	},
	{
		group: 'Together, and earlier versions',
		title: 'All documents in one repository',
		text: 'On the documents page: ⋯ and “Git for my documents…”. Each document gets a folder; the admins of a team can do the same for the team.',
		write: true,
		also: 'backup github gitlab git'
	},
	{
		group: 'Files and packages',
		title: 'Which file the pages come from',
		text: 'The one marked “main”. ⋯ at another file and “Use as main file” changes it.',
		write: true,
		also: 'root entry compile'
	},
	{
		group: 'Files and packages',
		title: 'With everything it needs',
		text: '⋯ and “Download as ZIP” brings all files and your own packages, for Typst on any computer.',
		also: 'export download backup'
	},
	{
		group: 'Files and packages',
		title: 'Your own packages',
		text: 'A document with a `typst.toml` can be imported by others. “Release…” freezes a version of it.',
		also: 'import template release layout'
	}
];

/** What fits, best first; all of it in its order without a query. */
export function search(query: string, readOnly: boolean, of = HELP): Found<Entry>[] {
	const all = of
		.filter((e) => !readOnly || !e.write)
		.map((e) => (readOnly && e.read ? { ...e, text: e.read } : e));
	if (!query.trim()) return all.map((item) => ({ item, marks: [] }));
	const forms = (k: string) => [keyText(k, true), keyText(k, false), k.replace('Mod', 'Cmd')];
	const keys = (e: Entry) => (e.keys ?? []).flatMap(forms).join(' ');
	return find(all, (e) => [e.title, e.text, e.also ?? '', keys(e), e.group], query);
}
