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
};
export type Compiled = { ok: boolean; pages: PageInfo[]; diagnostics: Diagnostic[] };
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
