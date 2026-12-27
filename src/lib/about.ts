// What is sent along with feedback: where somebody is, and with what. The dialog shows this very
// object, so that nothing is sent that wasn't seen.
import { count } from './count.ts';
import type { Diagnostic } from './core/types.ts';
import type { Context, Fault } from './report.ts';
import type { Workspace } from './workspace.svelte.ts';

type Row = Context['rows'][number];
/** What a page says about itself. */
export type Place = {
	/** "Editor" */
	page: string;
	/** The document, by id. */
	doc?: string;
	rows?: Row[];
	faults?: Fault[];
};
/** A page that can say it, and give a copy of its document. */
export type Site = {
	place: () => Place;
	copy?: () => Promise<{ bytes: Uint8Array<ArrayBuffer>; says: string }>;
};

const FAULTS = 20;
const LINE = 300;
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** "Firefox 146 on macOS", by what browsers call themselves; "" for others. */
export function browserOf(agent: string): string {
	// (Edge and Opera also say Chrome, and Chrome also Safari)
	const names: [string, RegExp][] = [
		['Edge', /Edg\/(\d+)/],
		['Opera', /OPR\/(\d+)/],
		['Firefox', /Firefox\/(\d+)/],
		['Chrome', /Chrome\/(\d+)/],
		['Safari', /Version\/(\d+).* Safari\//]
	];
	const found = names.find(([, r]) => r.test(agent));
	if (!found) return '';
	const systems: [string, RegExp][] = [
		['Android', /Android/],
		['iOS', /iPhone|iPad/],
		['Windows', /Windows/],
		['macOS', /Mac OS X/],
		['Linux', /Linux/]
	];
	const system = systems.find(([, r]) => r.test(agent))?.[0];
	return `${found[0]} ${found[1].exec(agent)![1]}${system ? ` on ${system}` : ''}`;
}

/** Of the whole app, and what the page adds. */
export function contextOf(
	place: Place,
	app: {
		path: string;
		at: Date;
		build: string;
		agent: string;
		width: number;
		height: number;
		dark: boolean;
		language: string;
		trail: string[];
	}
): Context {
	const time = app.at.toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' });
	const browser = browserOf(app.agent);
	const look = app.dark ? 'dark' : 'light';
	return {
		rows: [
			['Page', `${place.page}, ${app.path}`],
			['Time', time],
			['Wolframe', app.build],
			['Browser', browser ? `${browser} (${app.agent})` : app.agent],
			['Window', `${app.width} × ${app.height}, ${look}, language ${app.language}`],
			...(place.rows ?? [])
		],
		faults: place.faults ?? [],
		trail: app.trail
	};
}

/** The errors and warnings of a document, with the lines they are about. */
export function faultsOf(all: Diagnostic[], textOf: (path: string) => string | null): Fault[] {
	const shown = all.slice(0, FAULTS).map(({ message, path, from }): Fault => {
		const text = path && textOf(path);
		if (!path || !text)
			return { message: cut(message, LINE), where: path?.replace(/^\//, '') ?? '', line: '' };
		const before = text.slice(0, from).split('\n');
		return {
			message: cut(message, LINE),
			where: `${path.slice(1)}, line ${before.length}`,
			line: cut(text.split('\n')[before.length - 1].trim(), LINE)
		};
	});
	const more = all.length - shown.length;
	return more ? [...shown, { message: `and ${more} more`, where: '', line: '' }] : shown;
}

const STATES = {
	saved: 'Saved',
	saving: 'Saving',
	offline: 'Offline',
	signin: 'Signed out',
	refused: 'No access any more'
};
/** The open document. */
export function editorPlace(ws: Workspace): Place {
	const { sync, file, view, compiler } = ws;
	const line =
		file?.text && view ? view.state.doc.lineAt(view.state.selection.main.head).number : 0;
	const open = [
		ws.table && 'the table window',
		ws.finding && 'find in all files',
		ws.isPackage && 'it is a package'
	].filter(Boolean);
	const pages = compiler?.failure
		? `the compiler stopped: ${cut(compiler.failure, LINE)}`
		: compiler
			? count(compiler.pages.length, 'page') + (compiler.busy ? ', still working' : '')
			: 'no compiler yet';
	return {
		page: 'Editor',
		doc: sync.id,
		rows: [
			['Document', `“${ws.info?.title ?? ''}”, ${ws.readOnly ? 'only reading' : 'can write'}`],
			['Open', `${file?.path ?? 'no file'}${line ? `, line ${line}` : ''}`],
			...(open.length ? [['Also', open.join(', ')] as Row] : []),
			['State', `${STATES[sync.status]}${sync.unsent ? ', not everything sent' : ''}, ${pages}`]
		],
		faults: faultsOf(
			compiler?.problems ?? [],
			(path) => ws.files.find((f) => '/' + f.path === path)?.text?.toString() ?? null
		)
	};
}
