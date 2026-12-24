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
};
export type Hover = { code: boolean; text: string };
export type Target = { path: string; from: number; to: number };
export type Highlight = { from: number; to: number; class: string };
/** On a page (from 0), in pt from its top left. */
export type Place = { page: number; x: number; y: number };
export type Jump = { file: { path: string; pos: number } } | { url: string } | { place: Place };
