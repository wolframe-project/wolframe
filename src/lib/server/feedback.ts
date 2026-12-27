// What people send with the feedback button. Everybody who is signed in can send, only the admins
// (`admin.ts`) can read it. What the browser says is kept as text and never believed: who it is from
// comes from the login, the document's title from the database.
import { randomUUID } from 'node:crypto';
import { error } from '@sveltejs/kit';
import {
	KINDS,
	MAX_CONTEXT,
	MAX_COPY,
	MAX_PICTURE,
	MAX_TEXT,
	pictureType,
	unpack,
	type Context,
	type Received,
	type Report,
	type Whole
} from '#lib/report.ts';
import { unzip } from '#lib/zip.ts';
import { access } from './access.ts';
import { db, now, writeBlob } from './db.ts';

/** Picture and copy go this long after an admin was done with it. */
const KEPT = 30 * 86_400_000;
const HOUR = 3_600_000;
/** For one user in an hour. */
const OFTEN = 10;
/** With what a ZIP needs around them. */
export const MAX_REPORT = MAX_COPY + MAX_PICTURE + 2 ** 20;

/** Without an admin nobody could read it. */
export const feedbackOn = () => !!process.env.ADMIN_GROUP?.trim();

const isText = (v: unknown): v is string => typeof v === 'string';
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : error(400, 'Not a report'));
const text = (v: unknown) => (isText(v) ? v.toWellFormed() : error(400, 'Not a report'));

/** Only what belongs there, whatever was sent. */
function context(v: unknown): Context {
	const c = (v ?? {}) as Record<keyof Context, unknown>;
	const clean: Context = {
		rows: list(c.rows).map((r) => {
			const [name, value] = list(r);
			return [text(name), text(value)];
		}),
		faults: list(c.faults).map((f) => {
			const { message, where, line } = (f ?? {}) as Record<string, unknown>;
			return { message: text(message), where: text(where), line: text(line) };
		}),
		trail: list(c.trail).map(text)
	};
	if (JSON.stringify(clean).length > MAX_CONTEXT) error(413, 'Too large');
	return clean;
}

/** Keeps what `pack()` made; its id. */
export function take(user: string, bytes: Uint8Array): string {
	const since = new Date(Date.now() - HOUR).toISOString();
	const { n } = db
		.query<{ n: number }, [string, string]>(
			'SELECT count(*) n FROM feedback WHERE user = ? AND at > ?'
		)
		.get(user, since)!;
	if (n >= OFTEN) error(429, 'That was a lot at once. Try again in an hour.');

	let parts: ReturnType<typeof unpack>;
	let report: Partial<Report>;
	try {
		parts = unpack(unzip(bytes));
		report = JSON.parse(new TextDecoder().decode(parts.report!)) ?? {};
	} catch {
		error(400, 'Not a report');
	}
	const { picture, copy } = parts;
	const says = text(report.text).trim();
	if (!says) error(400, 'There is no text');
	if (says.length > MAX_TEXT) error(413, 'The text is too long');
	if (!KINDS.includes(report.kind!)) error(400, 'Not a report');
	if (picture && picture.length > MAX_PICTURE) error(413, 'The picture is too large');
	if (picture && !pictureType(picture)) error(400, 'Only PNG, JPEG and WebP pictures can be sent');
	if (copy && copy.length > MAX_COPY) error(413, 'The copy is too large');
	if (copy && !(copy[0] === 0x50 && copy[1] === 0x4b)) error(400, 'Not a report');
	const about = context(report.context);
	const doc = isText(report.doc) && access(user, report.doc) ? report.doc : null;

	const id = randomUUID();
	db.run(
		`INSERT INTO feedback (id, user, at, kind, text, doc, title, context, picture, copy)
		 VALUES (?, ?, ?, ?, ?, ?, (SELECT title FROM documents WHERE id = ?), ?, ?, ?)`,
		[
			...[id, user, now(), report.kind!, says, doc, doc, JSON.stringify(about)],
			picture && writeBlob(picture),
			copy && writeBlob(copy)
		]
	);
	return id;
}

// ---- for the admins ----

const COLUMNS = `f.id, f.user, coalesce(u.display, f.user) display, f.at, f.kind, f.text, f.doc,
	f.title, coalesce(json_extract(f.context, '$.rows[0][1]'), '') page, f.picture IS NOT NULL picture, f.copy IS NOT NULL copy, f.seen IS NOT NULL seen, f.done,
	(SELECT display FROM users WHERE name = f.done_by) doneBy`;
const FROM = 'FROM feedback f LEFT JOIN users u ON u.name = f.user';
const whole = <T extends Received>(r: T): T => ({
	...r,
	page: r.page.split(',')[0],
	picture: !!r.picture,
	copy: !!r.copy,
	seen: !!r.seen
});

/** The newest first. */
export const received = (): Received[] =>
	db.query<Received, []>(`SELECT ${COLUMNS} ${FROM} ORDER BY f.at DESC`).all().map(whole);

/** Nobody has opened these yet. */
export const fresh = () =>
	db
		.query<{ n: number }, []>('SELECT count(*) n FROM feedback WHERE seen IS NULL AND done IS NULL')
		.get()!.n;

export function one(id: string): Whole {
	const r = db
		.query<Received & { context: string }, [string]>(
			`SELECT ${COLUMNS}, f.context ${FROM} WHERE f.id = ?`
		)
		.get(id);
	if (!r) error(404, 'Not found');
	return { ...whole(r), context: JSON.parse(r.context) };
}
/** The hash of what was sent along. */
export function blobOf(id: string, what: 'picture' | 'copy'): string {
	const r = db
		.query<{ hash: string | null }, [string]>(`SELECT ${what} hash FROM feedback WHERE id = ?`)
		.get(id);
	return r?.hash ?? error(404, 'Not found');
}

export function mark(admin: string, id: string, change: { seen?: unknown; done?: unknown }): Whole {
	one(id);
	if (change.seen === true)
		db.run('UPDATE feedback SET seen = coalesce(seen, ?) WHERE id = ?', [now(), id]);
	// (done again: the first time counts for how long picture and copy stay)
	if (change.done === true)
		db.run('UPDATE feedback SET done = ?, done_by = ? WHERE id = ? AND done IS NULL', [
			now(),
			admin,
			id
		]);
	if (change.done === false)
		db.run('UPDATE feedback SET done = NULL, done_by = NULL WHERE id = ?', [id]);
	return one(id);
}
/** With picture and copy; their blobs go with `cleanBlobs()`. */
export function remove(id: string) {
	one(id);
	db.run('DELETE FROM feedback WHERE id = ?', [id]);
}
/** Picture and copy of what was done long enough ago. */
export const expire = () =>
	db.run('UPDATE feedback SET picture = NULL, copy = NULL WHERE done < ?', [
		new Date(Date.now() - KEPT).toISOString()
	]);
