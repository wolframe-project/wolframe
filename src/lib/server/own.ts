// Our own packages, `@wolframe/<name>:<version>`: documents with a `typst.toml`. A release is a
// frozen copy for everybody who is signed in. Until a version is released, it is the document as it
// is now, for those who can open it.
import { scaffold } from '#lib/package.ts';
import { asText, type Packed } from '#lib/zip.ts';
import { access } from './access.ts';
import { blobPath, db, now, writeBlob } from './db.ts';
import { filesOf, fromFiles, hasBlob, info, packed, setMeta, state } from './docs.ts';
import { manifest, type Fault, type Manifest } from './manifest.ts';

/** Why there is no release; the message is for the user. */
export class Refused extends Error {}

type Release = {
	name: string;
	version: string;
	by: string;
	at: string;
	blob: string;
	digest: string;
	data: string;
};
const releaseOf = (name: string, version: string) =>
	db
		.query<Release, [string, string]>('SELECT * FROM releases WHERE name = ? AND version = ?')
		.get(name, version);
const newestFirst = (a: { version: string }, b: { version: string }) =>
	Bun.semver.order(b.version, a.version);

/** The document that a name belongs to since its first release. `heir`: it is gone for good, and
 *  whoever made the last release may go on with the name from another one. */
function holder(name: string): { doc: string; heir: string | null } | null {
	const p = db
		.query<{ doc: string; there: 0 | 1 }, [string]>(
			`SELECT doc, EXISTS (SELECT 1 FROM documents WHERE id = doc) there FROM packages
			 WHERE name = ?`
		)
		.get(name);
	if (!p) return null;
	const last = db.query<{ by: string }, [string]>(
		'SELECT by FROM releases WHERE name = ? ORDER BY at DESC, rowid DESC LIMIT 1'
	);
	return { doc: p.doc, heir: p.there ? null : (last.get(name)?.by ?? null) };
}
/** Does the name belong to somebody else than this document? */
function taken(name: string, user: string, doc: string) {
	const h = holder(name);
	return h && h.doc !== doc && h.heir !== user ? h : null;
}

/** The documents that are this package at the moment, for this user: the one that counts first. */
function working(user: string, name: string): { doc: string; data: string; version: string }[] {
	const h = holder(name);
	return db
		.query<{ doc: string; data: string; version: string; owner: string }, [string]>(
			`SELECT m.doc, m.data, m.version, d.owner FROM manifests m JOIN documents d ON d.id = m.doc
			 WHERE m.name = ? AND d.deleted IS NULL ORDER BY d.created, d.rowid`
		)
		.all(name)
		.filter((m) => !h || (h.heir ? m.owner === h.heir : m.doc === h.doc))
		.filter((m) => access(user, m.doc));
}
const workingCopy = (user: string, name: string, version: string) =>
	working(user, name).find((m) => m.version === version)?.doc;

const pack = (files: Packed[]) =>
	new Bun.Archive(
		Object.fromEntries(files.map((f) => [f.path, f.bytes as Uint8Array<ArrayBuffer>])),
		{
			compress: 'gzip'
		}
	).bytes();

export type Found = {
	/** Changes with the document; null: a release, which never does. */
	live: string | null;
	bytes: () => Promise<Uint8Array>;
	files: () => Promise<Packed[]>;
};
/** The package for this user. Not there, not released and not theirs are all the same: null. */
export function archive(user: string, name: string, version: string): Found | null {
	const r = releaseOf(name, version);
	if (r) {
		const bytes = () => Bun.file(blobPath(r.blob)).bytes();
		return {
			live: null,
			bytes,
			files: async () =>
				Promise.all(
					[...(await new Bun.Archive(await bytes()).files())].map(async ([path, f]) => ({
						path,
						bytes: await f.bytes()
					}))
				)
		};
	}
	const doc = workingCopy(user, name, version);
	if (!doc) return null;
	const files = async () => packed(doc);
	return { live: `${doc}-${state(doc).seq}`, files, bytes: async () => pack(await files()) };
}
export const ownFiles = async (user: string, name: string, version: string) =>
	(await archive(user, name, version)?.files()) ?? null;

/** Equal for equal files. */
function digest(doc: string): string {
	const h = new Bun.CryptoHasher('sha256');
	for (const f of filesOf(doc)) {
		const content =
			f.blob ?? new Bun.CryptoHasher('sha256').update(f.text!.toString()).digest('hex');
		h.update(JSON.stringify([f.path, content]));
	}
	return h.digest('hex');
}

/** Freezes the document as it is on the server. `version` is the one the user saw. */
export async function release(user: string, doc: string, version: string): Promise<Release> {
	const check = (): Manifest => {
		if (access(user, doc) !== 'owner') throw new Refused('Only the owner can release it.');
		if (info(user, doc)!.deleted) throw new Refused('The document is in the trash.');
		const all = filesOf(doc);
		const m = manifest(all);
		if (!m) throw new Refused('The document is not a package: it has no typst.toml.');
		if ('fault' in m) throw new Refused(m.fault);
		if (m.version !== version)
			throw new Refused(`The version in typst.toml is ${m.version} now, not ${version}.`);
		if (releaseOf(m.name, version))
			throw new Refused(`${m.name} ${version} is released already, and stays as it is.`);
		const other = taken(m.name, user, doc);
		if (other) {
			const title = access(user, other.doc) && info(user, other.doc)?.title;
			throw new Refused(
				title
					? `The name “${m.name}” belongs to the document “${title}”.`
					: `The name “${m.name}” is taken.`
			);
		}
		const lost = all.find((f) => f.blob && !hasBlob(doc, f.blob));
		if (lost) throw new Refused(`${lost.path} isn't uploaded yet.`);
		return m;
	};
	const m = check();
	const { seq } = state(doc);
	const hash = digest(doc);
	const blob = writeBlob(await pack(packed(doc)));
	return db.transaction(() => {
		// packing took a moment: somebody else may have been faster
		if (releaseOf(m.name, version) || taken(m.name, user, doc)) {
			check(); // says why, unless typst.toml has changed as well
			throw new Refused(`Somebody else was faster with ${m.name} ${version}.`);
		}
		if (access(user, doc) !== 'owner') throw new Refused('Only the owner can release it.');
		db.run('INSERT OR REPLACE INTO packages (name, doc) VALUES (?, ?)', [m.name, doc]);
		db.run(
			`INSERT INTO releases (name, version, by, at, blob, doc, seq, data, digest)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			[m.name, version, user, now(), blob, doc, seq, JSON.stringify(m), hash]
		);
		return releaseOf(m.name, version)!;
	})();
}

export type Status = {
	/** Null while `typst.toml` is broken. */
	name: string | null;
	version: string | null;
	fault: string | null;
	/** The name belongs to another document; its title if this user can open it. */
	taken: { title: string | null } | null;
	/** The newest first. */
	releases: { name: string; version: string; at: string; by: string }[];
	/** Other files than in the newest release. */
	changed: boolean;
	/** Pictures that aren't on the server yet. */
	waiting: string[];
};
/** The document as a package; null if it isn't one. */
export function status(user: string, doc: string): Status | null {
	const all = filesOf(doc);
	const m = manifest(all);
	if (!m) return null;
	const [name, fault] = 'fault' in m ? [null, m.fault] : [m.name, null];
	const other = name ? taken(name, user, doc) : null;
	const releases = db
		.query<Release, [string]>(
			'SELECT * FROM releases WHERE name IN (SELECT name FROM packages WHERE doc = ?)'
		)
		.all(doc)
		.filter((r) => !name || r.name === name)
		.sort(newestFirst);
	return {
		name,
		version: 'fault' in m ? null : m.version,
		fault,
		taken: other && {
			title: (access(user, other.doc) && info(user, other.doc)?.title) || null
		},
		releases: releases.map(({ name, version, at, by }) => ({ name, version, at, by })),
		changed: releases.length > 0 && releases[0].digest !== digest(doc),
		waiting: all.filter((f) => f.blob && !hasBlob(doc, f.blob)).map((f) => f.path)
	};
}

export type OwnPackage = {
	name: string;
	version: string;
	released: boolean;
	description: string;
	template: boolean;
	/** The document it is made in, if this user can open it, and when its picture was made. */
	doc: string | null;
	picture: string | null;
};
/** All this user can import, by name, the newest version first. */
export function ownPackages(user: string): OwnPackage[] {
	const names = db
		.query<{ name: string }, []>(
			'SELECT name FROM releases UNION SELECT name FROM manifests WHERE name IS NOT NULL ORDER BY name'
		)
		.all();
	return names.flatMap(({ name }) => {
		const mine = working(user, name);
		const held = holder(name);
		const home = held && !held.heir && access(user, held.doc) ? info(user, held.doc) : null;
		const released = db
			.query<Release, [string]>('SELECT * FROM releases WHERE name = ?')
			.all(name)
			.map((r) => ({ ...r, released: true, doc: home }));
		const done = new Set(released.map((r) => r.version));
		const open = mine
			.filter(
				(m, i) => !done.has(m.version) && mine.findIndex((o) => o.version === m.version) === i
			)
			.map((m) => ({ ...m, released: false, doc: info(user, m.doc) }));
		return [...open, ...released].sort(newestFirst).map(({ version, released, data, doc }) => {
			const m = JSON.parse(data) as Exclude<Manifest | Fault, Fault>;
			return {
				name,
				version,
				released,
				description: m.description,
				template: !!m.template,
				doc: doc?.id ?? null,
				picture: doc?.picture ?? null
			};
		});
	});
}

/** A new document from the template in a package, `name:version`; null if there is none. */
export async function fromTemplate(user: string, title: string, spec: string) {
	const [name, version] = spec.split(':');
	const all = await ownFiles(user, name, version ?? '');
	const m = all && manifest(all.map((f) => ({ path: f.path, text: asText(f.path, f.bytes) })));
	if (!m || 'fault' in m || !m.template) return null;
	const { path, entrypoint } = m.template;
	const top = path ? `${path}/` : '';
	const files = all
		.filter((f) => f.path.startsWith(top))
		.map((f) => ({ path: f.path.slice(top.length), bytes: f.bytes }));
	const id = fromFiles(user, title, files);
	setMeta(id, { main: filesOf(id).find((f) => f.path === entrypoint)!.id });
	return id;
}

/** A document that is a package, with something in it to start from. */
export function newPackage(user: string, name: string, template: boolean): string {
	const files = Object.entries(scaffold(name, template)).map(([path, text]) => ({
		path,
		bytes: new TextEncoder().encode(text)
	}));
	const id = fromFiles(user, name, files);
	setMeta(id, { main: filesOf(id).find((f) => f.path === 'example.typ')!.id });
	return id;
}
