// The database, blobs by content hash, and the nightly backup. Opened when this module is loaded
// (`vite build` loads it too: give it a scratch DATA_DIR).
import { Database } from 'bun:sqlite';
import {
	existsSync,
	mkdirSync,
	readdirSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { dirname, join } from 'node:path';

export const DATA_DIR = process.env.DATA_DIR ?? 'data';
const BLOBS = join(DATA_DIR, 'blobs');
const BACKUPS = join(DATA_DIR, 'backups');
const KEEP = 14;
const DAY = 86_400_000;

mkdirSync(DATA_DIR, { recursive: true });
export const db = new Database(join(DATA_DIR, 'wolframe.db'), { create: true });
db.run('PRAGMA journal_mode = WAL');
db.run('PRAGMA synchronous = FULL'); // an answered edit survives a power cut
db.run('PRAGMA secure_delete = ON'); // what is deleted doesn't stay in the file as an empty place

db.run(`CREATE TABLE IF NOT EXISTS documents (
	id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL,
	main TEXT NOT NULL, -- a file id, so renaming the main file changes nothing
	created TEXT NOT NULL, edited TEXT NOT NULL,
	deleted TEXT, -- in the trash since
	searched INTEGER NOT NULL DEFAULT 0 -- the update its search text was written at
)`);
db.run('CREATE INDEX IF NOT EXISTS documents_owner ON documents (owner)');
// append-only and kept: the history is made from it
db.run(`CREATE TABLE IF NOT EXISTS updates (
	doc TEXT NOT NULL, seq INTEGER NOT NULL, user TEXT NOT NULL, at TEXT NOT NULL, data BLOB NOT NULL,
	PRIMARY KEY (doc, seq)
)`);
// of merged edits (`forgetOld`): everybody who wrote them, as JSON
if (!db.query("SELECT 1 FROM pragma_table_info('updates') WHERE name = 'people'").get())
	db.run('ALTER TABLE updates ADD COLUMN people TEXT');
// said about edits: `name` = the version that ends there is called `text`, `back` = the next edit goes
// back to edit number `text` (`history.ts`)
db.run(`CREATE TABLE IF NOT EXISTS marks (
	doc TEXT NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('name', 'back')),
	text TEXT NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (doc, seq, kind)
)`);
// a cache for loading, never a reason to delete updates
db.run(`CREATE TABLE IF NOT EXISTS snapshots (
	doc TEXT PRIMARY KEY, seq INTEGER NOT NULL, at TEXT NOT NULL, data BLOB NOT NULL
)`);
db.run(`CREATE TABLE IF NOT EXISTS members (
	doc TEXT NOT NULL, user TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('write', 'read')),
	PRIMARY KEY (doc, user)
)`);
db.run('CREATE INDEX IF NOT EXISTS members_user ON members (user)');
// a team owns documents as `team:<id>` (`teams.ts`)
db.run(
	'CREATE TABLE IF NOT EXISTS teams (id TEXT PRIMARY KEY, name TEXT NOT NULL, created TEXT NOT NULL)'
);
db.run(`CREATE TABLE IF NOT EXISTS team_members (
	team TEXT NOT NULL, user TEXT NOT NULL,
	role TEXT NOT NULL CHECK (role IN ('admin', 'write', 'read')), PRIMARY KEY (team, user)
)`);
db.run('CREATE INDEX IF NOT EXISTS team_members_user ON team_members (user)');
// the blobs a document may serve: knowing a hash isn't enough
db.run(`CREATE TABLE IF NOT EXISTS doc_blobs (
	doc TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (doc, hash)
)`);
// of the owner of the documents in them: a user, or a team together
db.run(`CREATE TABLE IF NOT EXISTS folders (
	id TEXT PRIMARY KEY, user TEXT NOT NULL, name TEXT NOT NULL, parent TEXT
)`);
db.run('CREATE INDEX IF NOT EXISTS folders_user ON folders (user)');
db.run(`CREATE TABLE IF NOT EXISTS placed (
	user TEXT NOT NULL, doc TEXT NOT NULL, folder TEXT NOT NULL, PRIMARY KEY (user, doc)
)`);
// the first page, made by the browser
db.run(`CREATE TABLE IF NOT EXISTS pictures (
	doc TEXT PRIMARY KEY, at TEXT NOT NULL, type TEXT NOT NULL, data BLOB NOT NULL
)`);
// whose packages are called `@name/…` (`namespace.ts`): given once and kept
db.run('CREATE TABLE IF NOT EXISTS namespaces (name TEXT PRIMARY KEY, user TEXT NOT NULL UNIQUE)');
// here and in `releases` with the namespace: `markus/sheet`
db.run('CREATE TABLE IF NOT EXISTS packages (name TEXT PRIMARY KEY, doc TEXT NOT NULL)');
// since round 4: where it may be used (`reach.ts`); what was released before is for everybody
if (!db.query("SELECT 1 FROM pragma_table_info('packages') WHERE name = 'reach'").get())
	db.run("ALTER TABLE packages ADD COLUMN reach TEXT NOT NULL DEFAULT 'public'");
db.run(`CREATE TABLE IF NOT EXISTS package_teams (
	name TEXT NOT NULL, team TEXT NOT NULL, PRIMARY KEY (name, team)
)`);
// releases that a document has used: it keeps them, whatever is changed about the package
db.run(`CREATE TABLE IF NOT EXISTS uses (
	doc TEXT NOT NULL, name TEXT NOT NULL, version TEXT NOT NULL, PRIMARY KEY (doc, name, version)
)`);
db.run('CREATE INDEX IF NOT EXISTS uses_name ON uses (name)');
db.run(`CREATE TABLE IF NOT EXISTS releases (
	name TEXT NOT NULL, version TEXT NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL, blob TEXT NOT NULL,
	PRIMARY KEY (name, version)
)`);
// since round 3: the document and its update a release was made from, its manifest as JSON, and a
// hash of its files
for (const c of ['doc TEXT', 'seq INTEGER', 'data TEXT', 'digest TEXT'])
	if (
		!db.query('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get('releases', c.split(' ')[0])
	)
		db.run(`ALTER TABLE releases ADD COLUMN ${c}`);
// documents with a typst.toml, the name as it is in there; name and version are null while it is
// broken
db.run(`CREATE TABLE IF NOT EXISTS manifests (
	doc TEXT PRIMARY KEY, name TEXT, version TEXT, data TEXT NOT NULL
)`);
db.run('CREATE INDEX IF NOT EXISTS manifests_name ON manifests (name)');
db.run(
	'CREATE TABLE IF NOT EXISTS users (name TEXT PRIMARY KEY, display TEXT NOT NULL, seen TEXT NOT NULL)'
);
// what people send with the feedback button, for the admins (`feedback.ts`). `picture` and `copy` are
// blobs: null when nothing was sent, or when they are gone some time after `done`
db.run(`CREATE TABLE IF NOT EXISTS feedback (
	id TEXT PRIMARY KEY, user TEXT NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL,
	doc TEXT, title TEXT, context TEXT NOT NULL, picture TEXT, copy TEXT,
	seen TEXT, done TEXT, done_by TEXT
)`);
// how long somebody's talk took, slide by slide: only for them (`runs.ts`)
db.run(`CREATE TABLE IF NOT EXISTS runs (
	id TEXT PRIMARY KEY, doc TEXT NOT NULL, user TEXT NOT NULL, at TEXT NOT NULL,
	seconds INTEGER NOT NULL, data TEXT NOT NULL
)`);
db.run('CREATE INDEX IF NOT EXISTS runs_doc ON runs (doc, user, at)');
// repositories (`git/store.ts`): of a single document (`doc`), or with all of an owner's (`owner`)
db.run(`CREATE TABLE IF NOT EXISTS repos (
	id TEXT PRIMARY KEY, owner TEXT UNIQUE, doc TEXT UNIQUE, url TEXT NOT NULL, web TEXT, branch TEXT,
	host_key TEXT, host_ok INTEGER NOT NULL DEFAULT 0, public_key TEXT NOT NULL,
	head TEXT, remote TEXT, looked TEXT, by TEXT NOT NULL, at TEXT NOT NULL,
	CHECK ((owner IS NULL) != (doc IS NULL))
)`);
// what was in a commit of each document (`places`): of every one both sides may still meet in
db.run(`CREATE TABLE IF NOT EXISTS repo_points (
	repo TEXT NOT NULL, id TEXT NOT NULL, n INTEGER NOT NULL, places TEXT NOT NULL,
	PRIMARY KEY (repo, id)
)`);
// what stands in somebody's commits
db.run(
	'CREATE TABLE IF NOT EXISTS git_people (user TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL)'
);
// one row per file, and one with an empty path for the title
db.run(`CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5 (
	doc UNINDEXED, path UNINDEXED, text, tokenize = 'unicode61 remove_diacritics 2'
)`);

export const now = () => new Date().toISOString();

export function blobPath(hash: string): string {
	if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('Not a blob hash');
	return join(BLOBS, hash.slice(0, 2), hash);
}

/** Stores the bytes and returns their hash. */
export function writeBlob(bytes: Uint8Array): string {
	const hash = new Bun.CryptoHasher('sha256').update(bytes).digest('hex');
	const file = blobPath(hash);
	if (!existsSync(file)) {
		mkdirSync(dirname(file), { recursive: true });
		const part = `${file}.part`; // never half a blob under a hash
		writeFileSync(part, bytes, { flush: true });
		renameSync(part, file);
	}
	return hash;
}

/** The same for a document, which may serve them from then on. */
export function putBlob(doc: string, bytes: Uint8Array): string {
	const hash = writeBlob(bytes);
	db.run('INSERT OR IGNORE INTO doc_blobs (doc, hash) VALUES (?, ?)', [doc, hash]);
	return hash;
}

/** After a backup was restored: takes back a blob that is still here but in no document any more.
 *  One that is in another document stays out of reach: knowing a hash isn't enough. */
export function reclaimBlob(doc: string, hash: string) {
	if (
		!existsSync(blobPath(hash)) ||
		db
			.query(
				`SELECT 1 FROM doc_blobs WHERE hash = $h UNION SELECT 1 FROM releases WHERE blob = $h
				 UNION SELECT 1 FROM feedback WHERE $h IN (picture, copy)`
			)
			.get({ $h: hash })
	)
		return;
	db.run('INSERT INTO doc_blobs (doc, hash) VALUES (?, ?)', [doc, hash]);
}

const backups = () =>
	existsSync(BACKUPS)
		? readdirSync(BACKUPS)
				.filter((f) => /^wolframe-\d{4}-\d\d-\d\d\.db$/.test(f))
				.sort()
		: [];

/** A copy of the database in DATA_DIR/backups, keeping the newest 14. */
export function backup(): string {
	mkdirSync(BACKUPS, { recursive: true });
	const file = join(BACKUPS, `wolframe-${now().slice(0, 10)}.db`);
	// complete before it takes the place of today's earlier one
	const part = `${file}.part`;
	rmSync(part, { force: true });
	db.run(`VACUUM INTO '${part.replaceAll("'", "''")}'`);
	renameSync(part, file);
	for (const old of backups().slice(0, -KEEP)) rmSync(join(BACKUPS, old));
	return file;
}

/** Deletes blobs that neither the database nor a kept backup refers to, so that every backup can be
 *  restored. New ones stay for longer than the oldest backup: after restoring one, only the browsers
 *  still know what was uploaded since. Throws, and deletes nothing, if a backup can't be read. */
export function cleanBlobs() {
	if (!existsSync(BLOBS)) return;
	const used = new Set<string>();
	const collect = (d: Database) => {
		// (backups from before there was feedback don't have that table)
		const feedback = d.query("SELECT 1 FROM sqlite_master WHERE name = 'feedback'").get()
			? 'UNION SELECT picture FROM feedback UNION SELECT copy FROM feedback'
			: '';
		for (const { hash } of d
			.query<{ hash: string | null }, []>(
				`SELECT hash FROM doc_blobs UNION SELECT blob FROM releases ${feedback}`
			)
			.all())
			if (hash) used.add(hash);
	};
	collect(db);
	for (const f of backups()) {
		const old = new Database(join(BACKUPS, f), { readonly: true });
		try {
			collect(old);
		} finally {
			old.close();
		}
	}
	for (const dir of readdirSync(BLOBS))
		for (const f of readdirSync(join(BLOBS, dir))) {
			const file = join(BLOBS, dir, f);
			if (!used.has(f) && statSync(file).mtimeMs < Date.now() - (KEEP + 1) * DAY) rmSync(file);
		}
}
