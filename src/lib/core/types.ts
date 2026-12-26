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
	/** The document to bring back from the trash (added by the client). */
	restore?: string;
};
export type Compiled = {
	ok: boolean;
	pages: PageInfo[];
	diagnostics: Diagnostic[];
	/** The packages it uses, also indirectly: "@markus/sheet:1.0.0". */
	packages: string[];
	/** What checking the spelling needs: "de". */
	dictionaries: string[];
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
	{ kind: 'text' | 'heading' | 'item'; inline: Inline[] } | { kind: 'code'; text: string };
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
