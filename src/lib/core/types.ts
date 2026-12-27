// What the core answers (core/src/{lib,ide}.rs). Positions are UTF-16, paths start with "/".
export type PageInfo = { hash: string; width: number; height: number };
export type Diagnostic = {
	severity: 'error' | 'warning';
	message: string;
	hints: string[];
	/** null: nowhere in particular. "@preview/…" inside a package. */
	path: string | null;
	from: number;
	to: number;
	/** What would solve it, one of them; only for the first ones. */
	fixes: Fix[];
	/** The document to bring back from the trash (added by the client). */
	restore?: string;
};
/** `label` says what it does, with code between ` and `. All changes are in the file of the problem. */
export type Fix = { label: string; changes: Change[] };
export type Compiled = {
	ok: boolean;
	pages: PageInfo[];
	diagnostics: Diagnostic[];
	/** The packages it uses, also indirectly: "@markus/sheet:1.0.0". */
	packages: string[];
	/** What checking the spelling needs: "de". */
	dictionaries: string[];
	/** It looks like something to present: wide pages, or marks for speakers. */
	slides: boolean;
	/** Those of our own that can change (added by the worker): by "@markus/sheet:1.0.0" what the
	 *  server called this state of them, null = not there. Released ones aren't in it. */
	live: Record<string, string | null>;
	/** Those that are in the trash: until when they work, and the document if it is this user's. */
	trash: Record<string, { until: string; doc: string | null }>;
};
export type Completion = {
	kind: string;
	label: string;
	/** What is inserted, with `${…}` for the places to fill in; null = the label. */
	apply: string | null;
	detail: string | null;
	/** What it replaces, if that isn't the word at the cursor. */
	over: [from: number, to: number] | null;
};
/** `doc`: what is documented; `text` is then the value of a variable, or empty. */
export type Hover = { code: boolean; text: string; doc: Doc | null };

/** Written by anybody: only ever shown as text. */
export type Block =
	| { kind: 'text' | 'heading'; inline: Inline[] }
	/** `level`: inside how many others. */
	| { kind: 'item'; inline: Inline[]; level?: number }
	| { kind: 'code'; text: string };
export type Inline =
	| { kind: 'text'; text: string }
	| { kind: 'code'; text: string }
	| { kind: 'strong'; inline: Inline[] }
	| { kind: 'emph'; inline: Inline[] }
	| { kind: 'link'; inline: Inline[]; url: string | null; at: Target | null };
export type Param = {
	name: string;
	types: string[];
	default: string | null;
	required: boolean;
	named: boolean;
	/** Takes any number of them. */
	variadic: boolean;
	docs: Block[];
};
export type Doc = {
	name: string;
	/** Null: it isn't a function. */
	params: Param[] | null;
	returns: string[];
	docs: Block[];
	/** In Typst's documentation. */
	url: string | null;
	/** Where it is defined. */
	at: Target | null;
};
/** The call around the cursor; `active` is the parameter the cursor is in. */
export type Signature = { doc: Doc; active: number | null; from: number };
/** What is written at a place; "other": a comment, raw text or a string. */
export type Mode = 'markup' | 'math' | 'code' | 'other';
/** `words`: in its part, with the headings below it. Null: it isn't printed, no file of the document
 *  includes its file. */
export type HeadingAt = {
	path: string;
	pos: number;
	level: number;
	text: string;
	words: number | null;
};
/** First the printed headings in their order, then the others. */
export type Outline = { headings: HeadingAt[]; words: number };
/** One page. */
export type Step = { page: number; notes: Block[] };
/** `hidden`: to be passed over. The title may be empty. */
export type Slide = { title: string; hidden: boolean; steps: Step[] };
/** `minutes`: how long the talk should take, if the document says so. `marked`: a package says which
 *  pages are one slide; otherwise each is one. */
export type Slides = { slides: Slide[]; minutes: number | null; marked: boolean };
/** What can be renamed: a label (also the key of a source) or a name in the code. */
export type Named = {
	name: string;
	kind: 'label' | 'name';
	places: Target[];
	/** So many calls with a parameter of this name can't be followed: they may mean it. */
	loose: number;
};
export type Change = { path: string; from: number; to: number; text: string };
/** Or why not: it means something else (in this file), it isn't a name, or it can't be called in a
 *  formula. */
export type Renamed = { changes: Change[] } | { taken: string } | 'invalid' | 'formula';
export type Target = { path: string; from: number; to: number };
export type Highlight = { from: number; to: number; class: string };
/** On a page (from 0), in pt from its top left. */
export type Place = { page: number; x: number; y: number };
export type Jump = { file: { path: string; pos: number } } | { url: string } | { place: Place };
/** "same": it is tidy already. */
export type Formatted = { change: Change } | 'same' | { error: Diagnostic };
/** A colour written in the code: "#rrggbb" or "#rrggbbaa". */
export type Colour = { from: number; to: number; hex: string };

/** Why something can't be done with a table (core/src/table.rs). */
export type No = 'code' | 'error' | 'placed' | 'merged' | 'header' | 'last' | 'other';
export type Cell = {
	x: number;
	y: number;
	colspan: number;
	rowspan: number;
	/** As it is written, without the brackets. */
	text: string;
	code: boolean;
	/** Where the text is; null: the last row ends before it. */
	at: [from: number, to: number] | null;
	/** … and all of the cell, with its brackets or `table.cell(…)`. */
	all: [from: number, to: number] | null;
};
export type Table = {
	from: number;
	to: number;
	columns: { width: string | null; align: 'left' | 'center' | 'right' | null }[];
	rows: number;
	/** So many rows from the top. */
	header: number;
	cells: Cell[];
	/** Why rows and columns, only the columns, or the alignment can't be changed. */
	shape: No | null;
	widths: No | null;
	aligns: No | null;
};
export type Looked = { table: Table } | { no: No };
export type TableOp =
	| { do: 'write'; cells: [x: number, y: number, text: string][] }
	| { do: 'addRow' | 'addColumn'; at: number; after: boolean }
	| { do: 'removeRow' | 'removeColumn'; at: number }
	| { do: 'moveRow' | 'moveColumn'; at: number; to: number }
	| { do: 'merge'; x: number; y: number; w: number; h: number }
	| { do: 'split'; x: number; y: number }
	| { do: 'header'; on: boolean }
	| { do: 'align'; columns: number[]; to: string }
	| { do: 'width'; column: number; to: string }
	| { do: 'paste'; x: number; y: number; rows: string[][] };
/** `changes`: in the order of the text, all places are those before any of them.
 *  `half`: the text of a cell isn't complete; `open` is the sign that is still open. */
export type Edited =
	{ changes: Change[] } | { half: { open: string | null; message: string } } | { no: No };
