// What somebody sends with the feedback button: what the dialog shows is exactly what is sent, for
// browser and server.
import { unzip, zip, type Packed } from './zip.ts';

export const KINDS = ['Problem', 'Idea', 'Other'] as const;
export type Kind = (typeof KINDS)[number];

const MB = 2 ** 20;
export const MAX_TEXT = 10_000;
export const MAX_CONTEXT = 100_000;
export const MAX_PICTURE = 10 * MB;
export const MAX_COPY = 50 * MB;

/** An error in the document, with the line it is about. */
export type Fault = { message: string; where: string; line: string };
export type Context = {
	/** "Browser", "Firefox 146 …" */
	rows: [name: string, value: string][];
	faults: Fault[];
	/** The last technical errors of the tab, oldest first. */
	trail: string[];
};
export type Report = {
	kind: Kind;
	text: string;
	/** The document it was sent from. */
	doc?: string;
	context: Context;
};
/** As the admins get it. */
export type Received = {
	id: string;
	user: string;
	display: string;
	at: string;
	kind: Kind;
	text: string;
	/** Null if it wasn't sent from a document they could open. */
	doc: string | null;
	title: string | null;
	/** Which page it was sent from: "Editor" */
	page: string;
	picture: boolean;
	copy: boolean;
	/** An admin has opened it. */
	seen: boolean;
	done: string | null;
	doneBy: string | null;
};
export type Whole = Received & { context: Context };

const NAMES = { report: 'report.json', picture: 'picture', copy: 'copy.zip' };
/** Letters can need several bytes, and what JSON escapes six. */
const LIMITS = { [NAMES.report]: MB, [NAMES.picture]: MAX_PICTURE, [NAMES.copy]: MAX_COPY };

/** All of it in one piece: it arrives as a whole or not at all. */
export function pack(report: Report, picture?: Uint8Array | null, copy?: Uint8Array | null) {
	const all: Packed[] = [
		{ path: NAMES.report, bytes: new TextEncoder().encode(JSON.stringify(report)) }
	];
	if (picture) all.push({ path: NAMES.picture, bytes: picture });
	if (copy) all.push({ path: NAMES.copy, bytes: copy });
	return zip(all, 0) as Uint8Array<ArrayBuffer>;
}
/** Nothing is unpacked if it isn't what `pack()` makes: a small ZIP can hold a lot. */
export function unpack(bytes: Uint8Array) {
	const all = unzip(bytes, LIMITS);
	const of = (name: string) => all.find((f) => f.path === name)?.bytes ?? null;
	return { report: of(NAMES.report), picture: of(NAMES.picture), copy: of(NAMES.copy) };
}

/** The kind of picture by its first bytes, null for anything else (an SVG could run something). */
export function pictureType(b: Uint8Array): string | null {
	const is = (at: number, ...bytes: number[]) => bytes.every((x, i) => b[at + i] === x);
	if (is(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
	if (is(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
	if (is(0, 0x52, 0x49, 0x46, 0x46) && is(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
	return null;
}

/** A fence that isn't in the text itself. */
const fence = (text: string) =>
	'`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
const block = (text: string) => `${fence(text)}\n${text}\n${fence(text)}`;

/** Everything in one piece, as Markdown: for an issue, or for whoever looks for the cause. */
export function asText(r: Whole): string {
	const { rows, faults, trail } = r.context;
	return [
		`# ${r.kind} from ${r.display} (${r.user}), ${r.at}`,
		block(r.text),
		'## Where',
		rows.map(([name, value]) => `- ${name}: ${value}`).join('\n'),
		...(faults.length
			? [
					'## Errors in the document',
					faults
						.map((f) =>
							[[f.message, f.where].filter(Boolean).join(', '), f.line && block(f.line)]
								.filter(Boolean)
								.join('\n')
						)
						.join('\n\n')
				]
			: []),
		...(trail.length ? ['## Technical errors in the tab', block(trail.join('\n'))] : []),
		[r.picture && 'A picture was sent along.', r.copy && 'A copy of the document was sent along.']
			.filter(Boolean)
			.join(' ')
	]
		.filter(Boolean)
		.join('\n\n');
}
