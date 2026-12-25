// Our own packages, `@<owner's namespace>/<name>:<version>`: documents with a `typst.toml`. A release
// is a frozen copy, for the documents that `reach.ts` allows it in. Until a version is released, it is
// the document as it is now, for those who can open it, also while it is in the trash.
//
// `name` is `markus/sheet` in everything here, but only `sheet` in a manifest.
import { importsIn } from '#lib/bundle.ts';
import { NAME, scaffold, VERSION } from '#lib/package.ts';
import { asText, type Packed } from '#lib/zip.ts';
import { access, Refused, TEAM } from './access.ts';
import { blobPath, db, now, writeBlob } from './db.ts';
import { filesOf, fromFiles, goneAt, hasBlob, info, packed, setMeta, state } from './docs.ts';
import { manifest, type Fault, type Manifest } from './manifest.ts';
import { namespaceOf } from './namespace.ts';
import {
	checkReach,
	covers,
	makerOf,
	noteUse,
	nowOf,
	OWN,
	reaches,
	reachOf,
	saveReach,
	uses,
	usersOf,
	type Reach
} from './reach.ts';

export type { Reach };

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

/** The document that a name belongs to since its first release; null: none, or it is gone for good,
 *  and its owner may go on with the name from another one. */
const holder = (name: string) =>
	db
		.query<{ doc: string }, [string]>(
			'SELECT p.doc FROM packages p JOIN documents d ON d.id = p.doc WHERE p.name = ?'
		)
		.get(name)?.doc ?? null;
/** The other document that the name belongs to. */
function taken(name: string, doc: string) {
	const h = holder(name);
	return h === doc ? null : h;
}
const nameOf = (doc: string, m: Manifest) => {
	const { owner } = db
		.query<{ owner: string }, [string]>('SELECT owner FROM documents WHERE id = ?')
		.get(doc)!;
	return `${namespaceOf(owner)}/${m.name}`;
};

type Working = { doc: string; data: string; version: string; deleted: string | null };
/** The documents that are this package at the moment, for this user: the one that counts first. */
function working(user: string, name: string): Working[] {
	const [ns, short] = name.split('/');
	const h = holder(name);
	return db
		.query<Working, [string, string]>(
			`SELECT m.doc, m.data, m.version, d.deleted FROM manifests m
			 JOIN documents d ON d.id = m.doc JOIN namespaces n ON n.user = d.owner
			 WHERE n.name = ? AND m.name = ? ORDER BY d.deleted IS NOT NULL, d.created, d.rowid`
		)
		.all(ns, short)
		.filter((m) => (!h || m.doc === h) && access(user, m.doc, true));
}
const workingCopy = (user: string, name: string, version: string) =>
	working(user, name).find((m) => m.version === version);

const pack = (files: Packed[]) =>
	new Bun.Archive(
		Object.fromEntries(files.map((f) => [f.path, f.bytes as Uint8Array<ArrayBuffer>])),
		{
			compress: 'gzip'
		}
	).bytes();

const releasedBytes = (r: Release) => Bun.file(blobPath(r.blob)).bytes();
const filesIn = async (r: Release): Promise<Packed[]> =>
	Promise.all(
		[...(await new Bun.Archive(await releasedBytes(r)).files())].map(async ([path, f]) => ({
			path,
			bytes: await f.bytes()
		}))
	);
/** Without asking who wants them. */
const releasedFiles = (name: string, version: string) => filesIn(releaseOf(name, version)!);

/** What a package is wanted for: a document, or something new of this owner (a user or a team).
 *  Without either it counts as one of the user's own documents. */
export type Where = { doc?: string; owner?: string };
const ownerOf = (doc: string) =>
	db.query<{ owner: string }, [string]>('SELECT owner FROM documents WHERE id = ?').get(doc)!.owner;

/** May this release be used there, by this user? */
function usable(user: string, name: string, version: string, { doc, owner = user }: Where) {
	const reach = reachOf(name) ?? OWN;
	const maker = makerOf(name);
	if (!doc) {
		const home = holder(name);
		return reaches(maker, reach, owner) || (owner === user && !!home && !!access(user, home));
	}
	const role = access(user, doc);
	if (!role) return false;
	if (uses(doc, name, version)) return true;
	// Whoever only reads can't try out names: they get what the document uses, or what is theirs too
	return reaches(maker, reach, ownerOf(doc)) && (role !== 'read' || reaches(maker, reach, user));
}

export type Found = {
	/** Changes with the document; null: a release, which never does. */
	live: string | null;
	/** It is a document in the trash: when it is gone for good, and for its owner which one it is. */
	trash: { until: string; doc: string | null } | null;
	bytes: () => Promise<Uint8Array>;
	files: () => Promise<Packed[]>;
};
/** The package for this user. Not there, not released and not theirs are all the same: null. */
export function archive(
	user: string,
	name: string,
	version: string,
	where: Where = {}
): Found | null {
	if (where.doc && !access(user, where.doc)) return null;
	const r = releaseOf(name, version);
	if (r) {
		if (!usable(user, name, version, where)) return null;
		// (what a reader looks at was used by somebody who writes, or is for them anyway)
		if (where.doc && access(user, where.doc) !== 'read') noteUse(where.doc, name, version);
		return {
			live: null,
			trash: null,
			bytes: () => releasedBytes(r),
			files: () => filesIn(r)
		};
	}
	const found = workingCopy(user, name, version);
	if (!found) return null;
	const { doc, deleted } = found;
	// kept when it is released (see `dropUses`)
	if (where.doc && where.doc !== doc && access(user, where.doc) !== 'read')
		noteUse(where.doc, name, version);
	const files = async () => packed(doc);
	return {
		live: `${doc}-${state(doc).seq}${deleted ? '-trash' : ''}`,
		trash: deleted
			? { until: goneAt(deleted), doc: access(user, doc) === 'owner' ? doc : null }
			: null,
		files,
		bytes: async () => pack(await files())
	};
}
export const ownFiles = async (user: string, name: string, version: string, where: Where = {}) =>
	(await archive(user, name, version, where)?.files()) ?? null;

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

/** Can they open the package's document themselves? For a team: somebody in it. */
const canOpen = (owner: string, home: string) =>
	owner.startsWith(TEAM)
		? db
				.query<{ user: string }, [string]>('SELECT user FROM team_members WHERE team = ?')
				.all(owner.slice(TEAM.length))
				.some((m) => !!access(m.user, home))
		: !!access(owner, home);
/** At the release: a document that has used the version before keeps it, unless its people have lost
 *  the package's document meanwhile. They would get what was written since. */
function dropUses(name: string, version: string, home: string) {
	for (const u of usersOf(name))
		if (u.version === version && !canOpen(u.owner, home))
			db.run('DELETE FROM uses WHERE doc = ? AND name = ? AND version = ?', [u.doc, name, version]);
}

/** Freezes the document as it is on the server. `version` is the one the user saw. Without `reach`
 *  it stays as it was, which is `OWN` for the first release. */
export async function release(
	user: string,
	doc: string,
	version: string,
	reach?: Reach
): Promise<Release> {
	const check = (): { m: Manifest; name: string } => {
		if (access(user, doc) !== 'owner') throw new Refused('Only the owner can release it.');
		if (info(user, doc)!.deleted) throw new Refused('The document is in the trash.');
		const all = filesOf(doc);
		const m = manifest(all);
		if (!m) throw new Refused('The document is not a package: it has no typst.toml.');
		if ('fault' in m) throw new Refused(m.fault);
		if (m.version !== version)
			throw new Refused(`The version in typst.toml is ${m.version} now, not ${version}.`);
		const name = nameOf(doc, m);
		if (releaseOf(name, version))
			throw new Refused(`${m.name} ${version} is released already, and stays as it is.`);
		const other = taken(name, doc);
		if (other)
			throw new Refused(
				`The name “${m.name}” belongs to the document “${info(user, other)?.title}”.`
			);
		const lost = all.find((f) => f.blob && !hasBlob(doc, f.blob));
		if (lost) throw new Refused(`${lost.path} isn't uploaded yet.`);
		if (reach) checkReach(ownerOf(doc), reach);
		return { m, name };
	};
	const { m, name } = check();
	const { seq } = state(doc);
	const hash = digest(doc);
	const blob = writeBlob(await pack(packed(doc)));
	return db.transaction(() => {
		// packing took a moment: another one may have been faster
		if (releaseOf(name, version) || taken(name, doc)) {
			check(); // says why, unless typst.toml has changed as well
			throw new Refused(`Another release was faster with ${m.name} ${version}.`);
		}
		if (access(user, doc) !== 'owner') throw new Refused('Only the owner can release it.');
		// its name comes from its owner, and that may be another one now
		if (nameOf(doc, m) !== name) throw new Refused('The document was moved meanwhile.');
		if (reach) checkReach(ownerOf(doc), reach);
		const to = reach ?? reachOf(name) ?? OWN;
		db.run('INSERT OR REPLACE INTO packages (name, doc, reach) VALUES (?, ?, ?)', [
			name,
			doc,
			to.who
		]);
		saveReach(name, to);
		dropUses(name, version, doc);
		db.run(
			`INSERT INTO releases (name, version, by, at, blob, doc, seq, data, digest)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			[name, version, user, now(), blob, doc, seq, JSON.stringify(m), hash]
		);
		return releaseOf(name, version)!;
	})();
}

export type Status = {
	/** Of its owner. */
	ns: string;
	/** Without the namespace; null while `typst.toml` is broken. */
	name: string | null;
	version: string | null;
	fault: string | null;
	/** The name belongs to another document; its title if this user can open it. */
	taken: { title: string | null } | null;
	/** The newest first. */
	releases: { /** With the namespace. */ name: string; version: string; at: string; by: string }[];
	/** Null before the first release. */
	reach: Reach | null;
	/** It belongs to a team. */
	team: boolean;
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
	const name = 'fault' in m ? null : nameOf(doc, m);
	const other = name && taken(name, doc);
	const releases = db
		.query<Release, [string]>(
			'SELECT * FROM releases WHERE name IN (SELECT name FROM packages WHERE doc = ?)'
		)
		.all(doc)
		.filter((r) => !name || r.name === name)
		.sort(newestFirst);
	return {
		ns: namespaceOf(info(user, doc)!.owner),
		name: 'fault' in m ? null : m.name,
		version: 'fault' in m ? null : m.version,
		fault: 'fault' in m ? m.fault : null,
		taken: other ? { title: info(user, other)?.title ?? null } : null,
		releases: releases.map(({ name, version, at, by }) => ({ name, version, at, by })),
		reach: name && !other ? nowOf(ownerOf(doc), reachOf(name)) : null,
		team: ownerOf(doc).startsWith(TEAM),
		changed: releases.length > 0 && releases[0].digest !== digest(doc),
		waiting: all.filter((f) => f.blob && !hasBlob(doc, f.blob)).map((f) => f.path)
	};
}

/** Changes where the releases can be used, at once. */
export function setReach(user: string, doc: string, reach: Reach) {
	if (access(user, doc) !== 'owner') throw new Refused('Only the owner can change that.');
	const m = manifest(filesOf(doc));
	const name = m && !('fault' in m) ? nameOf(doc, m) : null;
	if (!name || holder(name) !== doc) throw new Refused('It isn’t released yet.');
	checkReach(ownerOf(doc), reach);
	saveReach(name, reach);
}

/** Only the files that can import something. Pictures aren't read: one that is lost does no harm. */
const texts = (doc: string): Packed[] =>
	filesOf(doc).flatMap((f) =>
		f.text ? [{ path: f.path, bytes: new TextEncoder().encode(f.text.toString()) }] : []
	);
/** All packages of our own that these files need, also through others, as this user finds them. */
async function needed(user: string, files: Packed[]) {
	const seen = new Map<string, { name: string; version: string }>();
	async function follow(from: Packed[]) {
		for (const p of importsIn(from)) {
			const spec = `@${p.name}:${p.version}`;
			if (seen.has(spec)) continue;
			seen.set(spec, p);
			const working = releaseOf(p.name, p.version) ? null : workingCopy(user, p.name, p.version);
			try {
				if (working) await follow(texts(working.doc));
				else if (releaseOf(p.name, p.version)) await follow(await releasedFiles(p.name, p.version));
			} catch (e) {
				console.error(`${spec} can't be read`, e);
			}
		}
	}
	await follow(files);
	return seen;
}

/** Notes what the documents from before round 4 use, once: they keep it as well. */
export async function catchUpUses() {
	if (db.query<{ user_version: number }, []>('PRAGMA user_version').get()!.user_version >= 3)
		return;
	if (db.query('SELECT 1 FROM releases LIMIT 1').get())
		for (const { id, owner } of db
			.query<{ id: string; owner: string }, []>('SELECT id, owner FROM documents')
			.all()) {
			try {
				for (const { name, version } of (await needed(owner, texts(id))).values())
					if (releaseOf(name, version)) noteUse(id, name, version);
			} catch (e) {
				console.error(`what ${id} uses can't be read`, e);
			}
		}
	db.run('PRAGMA user_version = 3');
}

export type Effect = {
	/** Documents that use it now, and could not any more: they keep `versions`. `more`: that many
	 *  which the user can't open. */
	left: {
		docs: { id: string; title: string; ownerName: string }[];
		more: number;
		versions: string[];
	};
	/** What it imports that can't be used everywhere it could. */
	needs: {
		spec: string;
		/** Null: somebody else's, that can't be used here. It isn't said whether it exists. */
		released: boolean | null;
		/** Released, but only for the documents of this package's owner. */
		own: boolean;
	}[];
	/** Fewer documents than now. */
	less: boolean;
};
/** What it would mean to choose this for the package. */
export async function effect(user: string, doc: string, reach: Reach): Promise<Effect> {
	const owner = ownerOf(doc);
	const m = manifest(filesOf(doc));
	const name = m && !('fault' in m) ? nameOf(doc, m) : null;
	const mine = !!name && (holder(name) ?? doc) === doc;
	const old = mine ? reachOf(name) : null;
	const left: Effect['left'] = { docs: [], more: 0, versions: [] };
	if (name && mine) {
		const out = Map.groupBy(
			usersOf(name).filter(
				(u) =>
					// before the first release: whoever uses the document as it is
					(old ? reaches(owner, old, u.owner) : canOpen(u.owner, doc)) &&
					!reaches(owner, reach, u.owner)
			),
			(u) => u.doc
		);
		for (const [id, used] of out) {
			// (it may have been taken out of the text since)
			const now = await needed(user, texts(id));
			const versions = used.map((u) => u.version).filter((v) => now.has(`@${name}:${v}`));
			if (!versions.length) continue;
			left.versions = [...new Set([...left.versions, ...versions])];
			const d = info(user, id);
			if (d) left.docs.push({ id, title: d.title, ownerName: d.ownerName });
			else left.more++;
		}
	}
	const needs = importsIn(texts(doc)).flatMap((p): Effect['needs'] => {
		const spec = `@${p.name}:${p.version}`;
		const maker = makerOf(p.name);
		if (!maker || p.name === name) return [];
		const released = !!releaseOf(p.name, p.version);
		if (maker !== owner && !(released && usable(user, p.name, p.version, { doc })))
			return [{ spec, released: null, own: false }];
		if (!released)
			return maker === owner && reach.who === 'own' ? [] : [{ spec, released, own: false }];
		const theirs = reachOf(p.name) ?? OWN;
		const enough =
			maker === owner
				? covers(theirs, reach)
				: theirs.who === 'public' || (reach.who === 'own' && reaches(maker, theirs, owner));
		return enough ? [] : [{ spec, released, own: maker === owner && theirs.who === 'own' }];
	});
	return { left, needs, less: old ? !covers(reach, old) : left.docs.length + left.more > 0 };
}

/** Packages this document needs that aren't released, so that not everybody who can open it gets them. */
export async function unreleased(user: string, doc: string): Promise<string[]> {
	const owner = ownerOf(doc);
	const readers = db
		.query<{ user: string }, { $doc: string; $owner: string }>(
			`SELECT user FROM members WHERE doc = $doc
			 UNION SELECT user FROM team_members WHERE '${TEAM}' || team = $owner`
		)
		.all({ $doc: doc, $owner: owner })
		.map((r) => r.user);
	const out: string[] = [];
	for (const [spec, { name, version }] of await needed(user, texts(doc))) {
		if (releaseOf(name, version)) continue;
		const home = workingCopy(user, name, version)?.doc;
		if (!home || home === doc) continue;
		if (!readers.length || readers.some((r) => !access(r, home))) out.push(spec);
	}
	return out;
}

export type OwnPackage = {
	ns: string;
	/** Without the namespace. */
	name: string;
	version: string;
	released: boolean;
	/** Not released and in the trash: it works where it is imported, and isn't offered. */
	trashed: boolean;
	description: string;
	template: boolean;
	/** The document it is made in, if this user can open it, and when its picture was made. */
	doc: string | null;
	picture: string | null;
};
/** All this user can import there, those of the same owner first, by name, the newest version first. */
export function ownPackages(user: string, where: Where = {}): OwnPackage[] {
	if (where.doc && !access(user, where.doc)) return [];
	const first = where.doc ? ownerOf(where.doc) : (where.owner ?? user);
	const names = db
		.query<{ name: string }, [string]>(
			`SELECT name FROM (
				SELECT name FROM releases UNION
				SELECT n.name || '/' || m.name FROM manifests m JOIN documents d ON d.id = m.doc
				JOIN namespaces n ON n.user = d.owner WHERE m.name IS NOT NULL
			 ) ORDER BY substr(name, 1, instr(name, '/') - 1) != ?, name`
		)
		.all(namespaceOf(first));
	return names.flatMap(({ name }) => {
		const mine = working(user, name);
		const held = holder(name);
		const home = held ? info(user, held) : null;
		const released = db
			.query<Release, [string]>('SELECT * FROM releases WHERE name = ?')
			.all(name)
			.filter((r) => usable(user, name, r.version, where))
			.map((r) => ({ ...r, released: true, trashed: false, doc: home }));
		const open = mine
			.filter(
				(m, i) =>
					!releaseOf(name, m.version) && mine.findIndex((o) => o.version === m.version) === i
			)
			.map((m) => ({ ...m, released: false, trashed: !!m.deleted, doc: info(user, m.doc) }));
		return [...open, ...released]
			.sort(newestFirst)
			.map(({ version, released, trashed, data, doc }) => {
				const m = JSON.parse(data) as Exclude<Manifest | Fault, Fault>;
				return {
					ns: name.split('/')[0],
					name: m.name,
					version,
					released,
					trashed,
					description: m.description,
					template: !!m.template,
					doc: doc?.id ?? null,
					picture: doc?.picture ?? null
				};
			});
	});
}

const SPEC = new RegExp(`^(${NAME}/${NAME}):(${VERSION})$`);
/** A new document from the template in a package, `markus/sheet:1.0.0`; null if there is none. */
export async function fromTemplate(user: string, title: string, spec: string, owner = user) {
	const [, name, version] = SPEC.exec(spec) ?? [];
	const all = name ? await ownFiles(user, name, version, { owner }) : null;
	const m = all && manifest(all.map((f) => ({ path: f.path, text: asText(f.path, f.bytes) })));
	if (!m || 'fault' in m || !m.template) return null;
	const { path, entrypoint } = m.template;
	const top = path ? `${path}/` : '';
	const files = all
		.filter((f) => f.path.startsWith(top))
		.map((f) => ({ path: f.path.slice(top.length), bytes: f.bytes }));
	const id = fromFiles(user, title, files, owner);
	setMeta(id, { main: filesOf(id).find((f) => f.path === entrypoint)!.id });
	return id;
}

/** A document that is a package, with something in it to start from. */
export function newPackage(user: string, name: string, template: boolean, owner = user): string {
	const files = Object.entries(scaffold(`${namespaceOf(owner)}/${name}`, template)).map(
		([path, text]) => ({
			path,
			bytes: new TextEncoder().encode(text)
		})
	);
	const id = fromFiles(user, name, files, owner);
	setMeta(id, { main: filesOf(id).find((f) => f.path === 'example.typ')!.id });
	return id;
}
