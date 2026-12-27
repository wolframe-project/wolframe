// A repository and what one can do with it: connect, commit, push, pull. All of it by hand, nothing
// happens by itself. Who may do it is decided by the routes.
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { basename, join, resolve } from 'node:path';
import * as Y from 'yjs';
import type { Choice, GitCommit, GitDoc, GitFile, GitPull, GitRepo, GitState } from '#lib/git.ts';
import { rewrite } from '#lib/history.ts';
import {
	addBlob,
	addText,
	removeFile,
	rename,
	replaceFile,
	files as filesIn
} from '#lib/project.ts';
import { Refused, type User } from '../access.ts';
import { blobPath, db, now, writeBlob } from '../db.ts';
import { append, forget, state as stateOf } from '../docs.ts';
import { isEdit, setName } from '../history.ts';
import { address, type Address, ipOf, KNOWN, written } from './address.ts';
import { effects, merge, type Merged } from './merge.ts';
import {
	type Author,
	type Entry,
	list,
	oidOf,
	put,
	putCommit,
	putFiles,
	putTree,
	read
} from './objects.ts';
import { alone, git, GIT_DIR, GitError, tool } from './run.ts';
import {
	addRepo,
	dirOf,
	dropPlace,
	ownRepo,
	type Place,
	places as placesOf,
	removeRepo,
	type Repo,
	repoById,
	setPlace,
	setRepo,
	sharedRepo,
	startOver
} from './store.ts';
import {
	changes,
	committable,
	composed,
	described,
	encode,
	fits,
	folderName,
	freeFolder,
	holds,
	type Item,
	items,
	kept,
	live,
	type Live,
	type Moved,
	pair,
	within
} from './tree.ts';

const bare = (id: string) => join(dirOf(id), 'repo.git');
const MINE = 'refs/heads/wolframe';
const THEIRS = 'refs/remotes/there/head';
/** As for ZIP files. */
const MAX_FILES = 2000;
const MAX_BYTES = 200 * 2 ** 20;
/** The name of the version before a pull. */
const BEFORE = 'Before pulling from Git';

// ---- who a commit is from ----

const slug = (s: string) =>
	s
		.normalize('NFKD')
		.replace(/[^\w.-]+/g, '')
		.toLowerCase() || 'user';
/** At first made up: nobody's address is sent to a repository without them writing it. */
export const authorOf = (user: User): Author =>
	db
		.query<Author, [string]>('SELECT name, email FROM git_people WHERE user = ?')
		.get(user.name) ?? { name: user.display, email: `${slug(user.name)}@wolframe.invalid` };
export function setAuthor(user: string, name: unknown, email: unknown) {
	const n = String(name ?? '')
		.replace(/\s+/g, ' ')
		.trim();
	const e = String(email ?? '').trim();
	if (!n || n.length > 100 || /[<>\p{Cc}]/u.test(n)) throw new Refused('That is not a name.');
	if (e.length > 200 || !/^[^\s<>@,;\p{Cc}]+@[^\s<>@,;\p{Cc}]+$/u.test(e))
		throw new Refused('That is not an e-mail address.');
	db.run('INSERT OR REPLACE INTO git_people (user, name, email) VALUES (?, ?, ?)', [user, n, e]);
}

// ---- connecting ----

const nameOf = (a: Address) => a.path.replace(/^\/|\.git$/g, '');
export const fingerprint = (key: string) =>
	`SHA256:${new Bun.CryptoHasher('sha256')
		.update(Buffer.from(key.split(' ')[1], 'base64'))
		.digest('base64')
		.replace(/=+$/, '')}`;

export function shown(r: Repo): GitRepo {
	const a = address(r.url);
	const known = a.host in KNOWN ? KNOWN[a.host] : null;
	return {
		name: nameOf(a),
		site: known?.name ?? a.host,
		web: r.web,
		keys: known && r.web ? r.web + known.keys : null,
		key: r.public_key,
		ready: !!r.branch,
		fingerprint: r.host_ok || !r.host_key ? null : fingerprint(r.host_key),
		shared: !r.doc,
		folder: null
	};
}

/** The key of the server, as it says itself. */
async function hostKey(a: Address): Promise<string> {
	const ip = await ipOf(a);
	const { out } = await tool('ssh-keyscan', ['-T', '10', '-p', String(a.port), ip], 20_000);
	const keys = out
		.toString()
		.split('\n')
		.map((l) => /^\S+ ((ssh-ed25519|ecdsa-sha2-nistp\d+|ssh-rsa) [A-Za-z0-9+/=]+)$/.exec(l.trim()))
		.flatMap((m) => (m ? [m[1]] : []));
	const best = ['ssh-ed25519', 'ecdsa', 'ssh-rsa'].flatMap((k) =>
		keys.filter((x) => x.startsWith(k))
	);
	return best[0] ?? fail(`${a.host} doesn’t answer.`);
}
const fail = (message: string): never => {
	throw new GitError(message, 'away');
};

async function newKey(id: string, name: string): Promise<string> {
	const file = join(dirOf(id), 'key');
	for (const f of [file, `${file}.pub`]) rmSync(f, { force: true });
	const r = await tool('ssh-keygen', [
		...['-q', '-t', 'ed25519', '-N', '', '-C', `wolframe ${name}`, '-f', file]
	]);
	if (r.code) throw new Error(`ssh-keygen: ${r.err}`);
	return readFileSync(`${file}.pub`, 'utf8').trim();
}

/** What is connected: a single document, or all of an owner (`team:<id>`, or the user themself). */
export type For = { doc: string } | { owner: string };
export const repoFor = (f: For) => ('doc' in f ? ownRepo(f.doc) : sharedRepo(f.owner));

/** Makes a key for it. It is ready once `test()` was. */
export async function connect(user: string, f: For, typed: string): Promise<Repo> {
	const a = address(typed);
	const known = a.port === 22 && a.host in KNOWN ? KNOWN[a.host].key : null;
	const host_key = known ?? (await hostKey(a));
	const old = repoFor(f);
	if (old?.branch) throw new Refused('It is connected already.');
	if (old && old.url === written(a)) return old; // back, and on again: the key may be added there
	if (old) removeRepo(old.id);
	const id = crypto.randomUUID();
	mkdirSync(dirOf(id), { recursive: true, mode: 0o700 });
	try {
		addRepo({
			id,
			owner: 'owner' in f ? f.owner : null,
			doc: 'doc' in f ? f.doc : null,
			url: written(a),
			web: a.web,
			branch: null,
			host_key,
			host_ok: known ? 1 : 0,
			public_key: await newKey(id, nameOf(a)),
			...{ head: null, remote: null, looked: null, by: user, at: now() }
		});
	} catch (e) {
		rmSync(dirOf(id), { recursive: true, force: true });
		// two at once
		if (repoFor(f)) throw new Refused('It is connected already.');
		throw e;
	}
	return repoById(id)!;
}

/** Everything on the disk that an action needs. What isn't there any more is made again. */
const cleaned = new Set<string>();
async function ready(id: string): Promise<Repo> {
	const r = repoById(id);
	if (!r) throw new Refused('It isn’t connected any more.');
	const [dir, repo] = [dirOf(id), bare(id)];
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	if (!existsSync(join(repo, 'HEAD')))
		await git(['init', '--quiet', '--bare', '--object-format=sha1', '--template=', repo]);
	if (!cleaned.has(id)) {
		// left by a server that was stopped in the middle
		cleaned.add(id);
		for (const f of readdirSync(repo, { recursive: true, encoding: 'utf8' }))
			if (/(^|\/)(tmp_[^/]+|[^/]+\.(lock|part))$/.test(f)) rmSync(join(repo, f), { force: true });
	}
	if (!existsSync(join(dir, 'key'))) {
		setRepo(id, { public_key: await newKey(id, nameOf(address(r.url))) });
		startOver(id);
	}
	for (const c of [r.head, r.remote])
		if (c && (await git(['cat-file', '-e', `${c}^{commit}`], { repo, fine: () => true })).code)
			startOver(id);
	return repoById(id)!;
}

/** Settings for `ssh`: only this server at this address, only this key, only the host key we know. */
async function wire(r: Repo): Promise<{ url: string; env: Record<string, string> }> {
	if (!r.host_ok || !r.host_key)
		throw new GitError('The server’s key isn’t confirmed yet.', 'host');
	const a = address(r.url);
	const ip = await ipOf(a);
	const dir = dirOf(r.id);
	const quoted = (f: string) => `"${join(dir, f).replaceAll('%', '%%')}"`;
	writeFileSync(join(dir, 'known_hosts'), `there ${r.host_key}\n`);
	writeFileSync(
		join(dir, 'ssh_config'),
		[
			'Host there',
			...[`HostName ${ip}`, `Port ${a.port}`, `User ${a.user}`, 'HostKeyAlias there'],
			...[`IdentityFile ${quoted('key')}`, 'IdentitiesOnly yes', 'IdentityAgent none'],
			...[`UserKnownHostsFile ${quoted('known_hosts')}`, 'GlobalKnownHostsFile /dev/null'],
			...['StrictHostKeyChecking yes', 'UpdateHostKeys no', 'BatchMode yes'],
			...['PreferredAuthentications publickey', 'ForwardAgent no', 'ClearAllForwardings yes'],
			...['ProxyCommand none', 'ControlMaster no', 'ControlPath none', 'RequestTTY no'],
			...['ConnectTimeout 15', 'ServerAliveInterval 15', 'ServerAliveCountMax 3', 'LogLevel ERROR']
		].join('\n  ') + '\n'
	);
	const config = join(dir, 'ssh_config').replaceAll("'", "'\\''");
	return {
		url: `there:${a.path}`,
		env: { GIT_SSH_COMMAND: `ssh -F '${config}'`, GIT_SSH_VARIANT: 'ssh' }
	};
}

/** Can we read and write there? Takes the branch it has, and says how many files are in it. */
export const test = (id: string, compared?: string) =>
	alone(id, async (): Promise<{ files: number }> => {
		let r = await ready(id);
		if (!r.host_ok && compared && r.host_key && compared === fingerprint(r.host_key)) {
			setRepo(id, { host_ok: 1 });
			r = { ...r, host_ok: 1 };
		}
		const { url, env } = await wire(r);
		const repo = bare(id);
		const { out } = await git(['ls-remote', '--symref', url, 'HEAD', 'refs/heads/*'], {
			repo,
			env
		});
		const text = out.toString();
		const heads = [...text.matchAll(/^[0-9a-f]{40}\trefs\/heads\/(.+)$/gm)].map((m) => m[1]);
		const branch =
			/^ref: refs\/heads\/(.+)\tHEAD$/m.exec(text)?.[1] ??
			(heads.includes('main') ? 'main' : (heads[0] ?? 'main'));
		await git(['check-ref-format', `refs/heads/${branch}`]);
		// asks for the right to write without writing anything
		const probe = putCommit(
			repo,
			put(repo, '', 'tree'),
			[],
			{ name: 'Wolframe', email: '' },
			'Test'
		);
		await git(['push', '--dry-run', '--porcelain', url, `${probe}:refs/heads/${branch}`], {
			repo,
			env
		}).catch((e) => {
			if (!(e instanceof GitError) || e.fault !== 'behind') throw e;
		});
		setRepo(id, { branch });
		await fetch({ ...r, branch });
		const { entries } = await list(repo, repoById(id)!.remote);
		return { files: entries.length };
	});

export function disconnect(id: string) {
	return alone(id, async () => removeRepo(id));
}

/** What the other side has now. Changes nothing here. */
async function fetch(r: Repo) {
	const repo = bare(r.id);
	const { url, env } = await wire(r);
	const from = `refs/heads/${r.branch}`;
	let remote: string | null = null;
	const { out } = await git(['ls-remote', url, from], { repo, env });
	if (out.length) {
		await git(
			[
				'fetch',
				'--quiet',
				'--no-tags',
				'--no-write-fetch-head',
				'--force',
				url,
				`${from}:${THEIRS}`
			],
			{ repo, env }
		);
		remote = (await git(['rev-parse', '--verify', `${THEIRS}^{commit}`], { repo })).out
			.toString()
			.trim();
	}
	setRepo(r.id, { remote, looked: now() });
}
const connected = (r: Repo) => {
	if (!r.branch) throw new Refused('The connection isn’t tested yet.');
	return r;
};
export const look = (id: string) =>
	alone(id, async () => {
		await fetch(connected(await ready(id)));
	});

// ---- which documents ----

type Doc = { id: string; title: string; deleted: string | null };
/** Those in the repository. One with a repository of its own is not in the one with all. */
function docsIn(r: Repo): Doc[] {
	if (r.doc)
		return db
			.query<Doc, [string]>('SELECT id, title, deleted FROM documents WHERE id = ?')
			.all(r.doc);
	return db
		.query<Doc, [string]>(
			`SELECT id, title, deleted FROM documents WHERE owner = ?
			 AND id NOT IN (SELECT doc FROM repos WHERE doc IS NOT NULL AND branch IS NOT NULL)
			 ORDER BY created, id`
		)
		.all(r.owner!);
}
const placeFor = (all: Place[], repo: string, doc: string): Place =>
	all.find((p) => p.doc === doc) ?? { repo, doc, folder: null, there: null, files: [] };

// ---- what there is to do ----

const counts = new Map<string, [number, number]>();
/** How many commits only one side has: ours, theirs. */
async function apart(r: Repo): Promise<[number, number]> {
	const key = `${r.id} ${r.head} ${r.remote}`;
	const had = counts.get(key);
	if (had || r.head === r.remote || !existsSync(bare(r.id))) return had ?? [0, 0];
	const count = async (args: string[]) =>
		(await git(['rev-list', '--count', ...args], { repo: bare(r.id) })).out.toString();
	let is: [number, number];
	if (!r.head) is = [0, Number(await count([r.remote!]))];
	else if (!r.remote) is = [Number(await count([r.head])), 0];
	else {
		const both = await count(['--left-right', `${r.head}...${r.remote}`]);
		is = both.split('\t').map(Number) as [number, number];
	}
	if (counts.size > 1000) counts.clear();
	counts.set(key, is);
	return is;
}
async function commits(r: Repo, range: string[], most: number, path = ''): Promise<GitCommit[]> {
	const { out } = await git(
		[
			...['log', '-z', `--max-count=${most}`, '--format=%H%x1f%s%x1f%an%x1f%cI%x1f'],
			...[...range, '--', ...(path ? [path] : [])]
		],
		{ repo: bare(r.id) }
	);
	const [ahead] = await apart(r);
	const mine = ahead
		? new Set(
				(
					await git(['rev-list', r.head!, ...(r.remote ? [`^${r.remote}`] : [])], {
						repo: bare(r.id)
					})
				).out
					.toString()
					.split('\n')
			)
		: new Set<string>();
	return out
		.toString()
		.split('\0')
		.filter(Boolean)
		.map((l) => {
			const [id, message, who, at] = l.split('\x1f');
			return {
				id,
				message: message.slice(0, 200),
				who: who.slice(0, 100),
				at: new Date(at).toISOString(),
				pushed: !mine.has(id)
			};
		});
}

const byTitle = (a: { title: string }, b: { title: string }) =>
	a.title.localeCompare(b.title, 'en');
const leftOut = (files: Live[]) => files.filter((f) => !committable(f.path)).map((f) => f.path);

/** What waits in one document. */
async function waits(r: Repo, all: Place[], d: Doc) {
	const p = placeFor(all, r.id, d.id);
	const now = live(d.id);
	const files = changes(p.files, await items(now, p.files));
	return { p, now, files, title: !r.doc && p.folder !== null && !fits(p.folder, d.title) };
}

/** Only for the dot: is there something to commit or push? */
export async function anything(r: Repo, doc: string): Promise<boolean> {
	const d = docsIn(r).find((d) => d.id === doc);
	if (!d) return false;
	const { files, title } = await waits(r, placesOf(r.id), d);
	return files.length > 0 || title || (await apart(r))[0] > 0;
}

/** Of one document, or without `doc` of all. */
export async function status(r: Repo, doc?: string): Promise<Omit<GitState, 'busy'>> {
	const all = placesOf(r.id);
	const mine = docsIn(r);
	const out = {
		...{ files: [] as GitFile[], docs: [] as GitDoc[], left: [] as string[], title: false },
		folder: null as string | null
	};
	for (const d of mine) {
		if (doc ? d.id !== doc : d.deleted) continue;
		const w = await waits(r, all, d);
		out.left.push(...leftOut(w.now));
		if (doc) Object.assign(out, { files: w.files, title: w.title, folder: w.p.folder });
		else if (w.files.length || w.title)
			out.docs.push({
				...{ doc: d.id, title: d.title, files: w.files.length },
				kind: w.p.folder === null ? 'new' : w.files.length ? 'changed' : 'title'
			});
	}
	out.docs.sort(byTitle);
	if (!doc)
		for (const p of all)
			if (p.folder !== null && !mine.some((d) => d.id === p.doc))
				out.docs.push({ doc: '', title: p.folder, kind: 'gone', files: p.files.length });
	const { folder, ...rest } = out;
	const [ahead, behind] = await apart(r);
	const repo = bare(r.id);
	const path = doc && !r.doc ? folder : '';
	const touched = async () => {
		const { out } = await git(
			[
				'diff-tree',
				'-r',
				'--name-only',
				'--no-renames',
				'-z',
				r.remote ?? put(repo, '', 'tree'),
				r.head!
			],
			{ repo }
		);
		return new Set(
			out
				.toString()
				.split('\0')
				.filter(Boolean)
				.map((p) => p.split('/')[0])
		).size;
	};
	const there = behind ? await commits(r, [r.remote!, ...(r.head ? [`^${r.head}`] : [])], 50) : [];
	return {
		...rest,
		repo: { ...shown(r), folder: r.doc ? null : folder },
		...{ ahead, behind, looked: r.looked },
		aheadDocs: ahead && !r.doc ? await touched() : 0,
		behindBy: [...new Set(there.map((c) => c.who))].slice(0, 3),
		log: r.head && path !== null ? await commits(r, [r.head], 5, path) : []
	};
}

// ---- committing ----

const textOf = (f: Item) => encode(f.text!, f);
/** Puts what is in these files into the repository. */
async function store(repo: string, files: Item[], there: Set<string>) {
	const fresh = files.filter((f) => !there.has(f.oid));
	for (const f of fresh)
		if (f.text !== undefined && put(repo, textOf(f)) !== f.oid)
			throw new Error(`${f.path}: not the bytes that were expected`);
	await putFiles(repo, [
		...new Set(fresh.flatMap((f) => (f.blob ? [resolve(blobPath(f.blob))] : [])))
	]);
}

const topNames = (entries: Entry[], but: (string | null)[]) => {
	const own = new Set(but);
	return new Set(
		entries.flatMap((e) => {
			const top = (e.path ?? e.raw).split('/')[0];
			return own.has(top) ? [] : [top.toLowerCase()];
		})
	);
};

/** Commits the files of these documents as they are now; without `docs` of all that have changed. */
export const commit = (id: string, user: User, message: string, docs?: string[]) =>
	alone(id, async () => {
		if (!message.trim()) throw new Refused('A commit needs a few words about what has changed.');
		const r = connected(await ready(id));
		const repo = bare(id);
		const { entries, trees } = await list(repo, r.head);
		const all = placesOf(id);
		const mine = docsIn(r);
		const moves: Moved[] = [];
		const next: Place[] = [];
		const gone = docs ? [] : all.filter((p) => !mine.some((d) => d.id === p.doc));
		const taken = topNames(
			entries,
			all.map((p) => p.folder)
		);
		for (const p of all) if (p.folder && !gone.includes(p)) taken.add(p.folder.toLowerCase());
		const have = new Set(entries.map((e) => e.oid));
		for (const d of mine) {
			if (docs ? !docs.includes(d.id) : d.deleted) continue;
			const p = placeFor(all, id, d.id);
			const now = await items(live(d.id), p.files);
			let folder = r.doc ? '' : p.folder;
			if (folder === null || (!r.doc && !fits(folder, d.title))) {
				if (folder) taken.delete(folder.toLowerCase());
				folder = freeFolder(d.title, taken);
			}
			if (folder === p.folder && !changes(p.files, now).length) continue;
			await store(repo, now, have);
			moves.push({ from: p.folder, to: folder, files: now });
			next.push({ ...p, folder, files: now.map(kept) });
		}
		for (const p of gone)
			if (p.folder !== null) moves.push({ from: p.folder, to: null, files: [] });
		const tree = putTree(repo, composed(entries, moves), trees);
		const before = r.head
			? (await git(['rev-parse', `${r.head}^{tree}`], { repo })).out.toString().trim()
			: put(repo, '', 'tree');
		if (tree === before && !gone.length) throw new Refused('There is nothing to commit.');
		const head =
			tree === before
				? r.head
				: putCommit(repo, tree, r.head ? [r.head] : [], authorOf(user), message.slice(0, 5000));
		db.transaction(() => {
			for (const p of next) setPlace(p);
			for (const p of gone)
				// (while the other side still has its folder, a pull has to know about it)
				if (p.there === null) dropPlace(id, p.doc);
				else setPlace({ ...p, folder: null, files: [] });
			setRepo(id, { head });
		})();
		await keepRefs(repoById(id)!);
	});
/** So that `gc` keeps what the database knows. */
async function keepRefs(r: Repo) {
	const repo = bare(r.id);
	if (r.head) await git(['update-ref', MINE, r.head], { repo });
	if (r.remote) await git(['update-ref', THEIRS, r.remote], { repo });
}

export const push = (id: string) =>
	alone(id, async () => {
		const r = connected(await ready(id));
		if (!r.head) throw new Refused('There is nothing to push.');
		const { url, env } = await wire(r);
		try {
			await git(['push', '--porcelain', '--no-verify', url, `${r.head}:refs/heads/${r.branch}`], {
				repo: bare(id),
				env
			});
		} catch (e) {
			if (e instanceof GitError && e.fault === 'behind') await fetch(r); // to say what is there
			throw e;
		}
		db.transaction(() => {
			setRepo(id, { remote: r.head, looked: now() });
			const mine = new Set(docsIn(r).map((d) => d.id));
			for (const p of placesOf(id))
				if (p.folder === null && !mine.has(p.doc)) dropPlace(id, p.doc);
				else setPlace({ ...p, there: p.folder });
		})();
		await keepRefs(repoById(id)!);
	});

// ---- pulling ----

/** Files that were renamed between two commits: before → after. */
async function renames(repo: string, a: string | null, b: string) {
	const out = new Map<string, string>();
	if (!a || a === b) return out;
	const r = await git(['diff-tree', '-r', '-M', '-z', '--diff-filter=R', '--name-status', a, b], {
		repo
	});
	const all = r.out.toString().split('\0');
	for (let i = 0; i + 2 < all.length; i += 3) out.set(all[i + 1], all[i + 2]);
	return out;
}
/** Where a path of a folder is now, if it is still in the folder. */
const follow = (moves: Map<string, string>, from: string, to: string, path: string) => {
	const [a, b] = [from && `${from}/`, to && `${to}/`];
	const now = moves.get(a + path);
	return now === undefined ? path : now.startsWith(b) ? now.slice(b.length) : null;
};
const isIn = async (repo: string, older: string, newer: string) =>
	!(await git(['merge-base', '--is-ancestor', older, newer], { repo, fine: (c) => c === 1 })).code;

type Part = {
	d: Doc;
	p: Place;
	/** Its folder there. */
	folder: string;
	/** As it was when this was worked out. */
	doc: Y.Doc;
	ours: Item[];
	theirs: Item[];
	merged: Merged[];
	/** The same without what isn't committed here, if there was nothing to choose. */
	clean: Merged[] | null;
};

/** The first step of a pull only says what it would do. With `choices` it is done, if they are enough:
 *  somebody may have written meanwhile, then there can be new places. `at` is the commit that was
 *  shown, `may` is asked right before anything is changed. */
export const pull = (
	id: string,
	user: User,
	go?: { at: string; choices: Record<string, Choice>; may: () => boolean }
) =>
	alone(id, async (): Promise<GitPull> => {
		let r = connected(await ready(id));
		if (!go) {
			await fetch(r);
			r = repoById(id)!;
		}
		const repo = bare(id);
		const { head, remote } = r;
		const nothing = {
			at: remote ?? '',
			commits: [],
			changes: [],
			places: [],
			left: [],
			done: false
		};
		if (go && go.at !== remote) throw new Refused('The repository has changed. Please pull again.');
		if (!remote || remote === head || (head && (await isIn(repo, remote, head)))) return nothing;

		const base = head
			? (await git(['merge-base', head, remote], { repo, fine: (c) => c === 1 })).out
					.toString()
					.trim()
					.slice(0, 40) || null
			: null;
		const onward = !head || base === head;
		const [was, here, there] = [
			await list(repo, base),
			await list(repo, head),
			await list(repo, remote)
		];
		const [oursMoved, theirsMoved] = [
			await renames(repo, base, head ?? remote),
			await renames(repo, base, remote)
		];
		const all = placesOf(id);
		const mine = docsIn(r);
		const tops = new Set(there.entries.flatMap((e) => (e.path ? [e.path.split('/')[0]] : [])));
		const given = new Set<string>(); // folders that get their names now
		const parts: Part[] = [];
		const lost = new Set<string>(); // documents whose folder was deleted there
		const result: Omit<GitPull, 'done'> = { ...nothing, changes: [], places: [], left: [] };
		const log = await commits(r, [remote, ...(head ? [`^${head}`] : [])], 100);
		result.commits = log;
		const lastBy = await whoChanged(repo, base ?? '', remote);

		for (const d of mine) {
			const p = placeFor(all, id, d.id);
			// both sides know nothing of each other yet: folders are found by their names
			let folder = r.doc ? '' : p.there;
			if (folder === null && !base) {
				const name = p.folder ?? freeFolder(d.title, given);
				if (tops.has(name)) folder = name;
			}
			if (folder === null) continue;
			const [b, t] = [
				within(was.entries, base ? (r.doc ? '' : p.there) : null),
				within(there.entries, folder)
			];
			const sum = (l: typeof b) => l.map((e) => `${e.mode} ${e.oid} ${e.path}`).join('\0');
			if (!t.length) {
				if (b.length) lost.add(d.id);
				continue; // (its files stay here)
			}
			if (sum(b) === sum(t)) continue;
			if (t.length > MAX_FILES || t.reduce((n, e) => n + e.size, 0) > MAX_BYTES)
				throw new GitError('It has more files than a document can hold.', 'large');

			const [bases, theirs] = [
				await described(repo, b, p.files),
				await described(repo, t, p.files)
			];
			// (now, in one go: what comes after this is put on top by Yjs, wherever somebody writes)
			const doc = new Y.Doc();
			Y.applyUpdate(doc, stateOf(d.id).update);
			const files = live(d.id);
			const ours = await items(files, p.files);
			const mineNow = pair(p.files, ours);
			const theirsOf = (f: Item) => {
				const to = follow(theirsMoved, folder!, folder!, f.path);
				return theirs.find((x) => x.path === to);
			};
			const inHead = (f: Item) => {
				const to = follow(oursMoved, p.there ?? '', p.folder ?? '', f.path);
				return p.files.find((x) => x.path === to);
			};
			const m = await merge(repo, {
				...{ base: bases, ours, theirs, theirsOf, choices: go?.choices },
				oursOf: (f) => {
					const k = inHead(f);
					return k && mineNow.get(k);
				}
			});
			let clean: Merged[] | null = null;
			if (!onward) {
				const mineThen = await described(repo, within(here.entries, p.folder), p.files);
				for (const x of mineThen) x.id = p.files.find((k) => k.path === x.path)?.id ?? '';
				const c = await merge(repo, {
					...{ base: bases, ours: mineThen, theirs, theirsOf },
					oursOf: (f) => {
						const to = inHead(f)?.path;
						return mineThen.find((x) => x.path === to);
					}
				});
				if (!c.places.length) clean = c.files;
			}
			parts.push({ d, p, folder, doc, ours, theirs, merged: m.files, clean });
			const touched = effects(ours, m.files);
			if (touched.length || m.places.length)
				result.changes.push({ doc: d.id, title: d.title, files: touched });
			for (const c of m.places) {
				const there = m.files.find((f) => f.path === c.path)?.theirs?.path ?? c.path;
				const by = lastBy.get(folder ? `${folder}/${there}` : there);
				result.places.push({
					...{ ...c, doc: d.id, title: d.title },
					...{ who: by?.who ?? '', at: by?.at ?? '' }
				});
			}
			result.left.push(
				...there.entries.flatMap((e) => {
					if (folder && !e.path?.startsWith(`${folder}/`)) return [];
					const path = folder ? e.path!.slice(folder.length + 1) : e.path;
					return holds({ ...e, path }) ? [] : [path ?? '?'];
				})
			);
		}
		result.changes.sort(byTitle);
		result.places.sort(byTitle); // (those of one document stay in their order)
		if (!go || result.places.some((p) => !p.choice)) return { ...result, done: false };

		// ---- from here on it is done ----
		await apply(r, user, parts, lost, { here, there, base, onward }, go.may);
		return { ...result, done: true };
	});

/** Who last changed each path on the way from one commit to another. */
async function whoChanged(repo: string, base: string, to: string) {
	const { out } = await git(
		[
			...[
				'log',
				'-z',
				'--max-count=500',
				'--name-only',
				'--no-renames',
				'--format=%x1e%an%x1f%cI%x1f'
			],
			...[to, ...(base ? [`^${base}`] : [])]
		],
		{ repo }
	);
	const all = new Map<string, { who: string; at: string }>();
	for (const c of out.toString().split('\x1e').slice(1)) {
		const [who, at, paths] = c.split('\x1f');
		for (const p of paths.split(/[\0\n]/))
			if (p && !all.has(p)) all.set(p, { who: who.slice(0, 100), at: new Date(at).toISOString() });
	}
	return all;
}

type Sides = {
	here: Awaited<ReturnType<typeof list>>;
	there: Awaited<ReturnType<typeof list>>;
	base: string | null;
	onward: boolean;
};
async function apply(
	r: Repo,
	user: User,
	parts: Part[],
	lost: Set<string>,
	{ here, there, base, onward }: Sides,
	may: () => boolean
) {
	const repo = bare(r.id);
	// what comes from there, as blobs of ours (nobody can reach them yet)
	const blobs = new Map<string, string>();
	for (const { merged } of parts)
		for (const { is, theirs, ours } of merged)
			if (is === 'theirs' && theirs!.text === undefined && ours?.oid !== theirs!.oid) {
				const { oid } = theirs!;
				if (!blobs.has(oid)) blobs.set(oid, writeBlob((await read(repo, [oid])).get(oid)!));
			}
	const done = parts.map((x) => ({ ...x, ...edited(x, blobs) }));

	// the commit both sides meet in, and what is in it of each document
	let head = r.remote!;
	const next: Place[] = [];
	const all = placesOf(r.id);
	if (onward) {
		for (const { d, p, folder, theirs, ids } of done)
			next.push({
				...{ repo: r.id, doc: d.id, folder, there: folder },
				files: theirs.map((t) => kept({ ...t, id: ids.get(t) ?? idThere(p, t) }))
			});
		for (const p of all) {
			if (next.some((n) => n.doc === p.doc)) continue;
			if (lost.has(p.doc)) next.push({ ...p, folder: null, there: null, files: [] });
		}
	} else {
		const have = new Set([...here.entries, ...there.entries].map((e) => e.oid));
		const moves: Moved[] = [];
		const mine = new Set(docsIn(r).map((d) => d.id));
		const tops = topNames(
			there.entries,
			all.map((p) => p.there)
		);
		for (const p of all) if (p.folder) tops.add(p.folder.toLowerCase());
		for (const p of all) {
			const x = done.find((x) => x.d.id === p.doc);
			let folder = p.folder;
			let files = p.files;
			if (x) {
				const from = x.clean ?? x.merged;
				const whole = from.map((f): Item => {
					const text = typeof f.is === 'object' ? f.is.text : f[f.is]!.text;
					const source = typeof f.is === 'object' ? undefined : f[f.is]!;
					const id = f.ours?.id || (f.theirs && x.ids.get(f.theirs)) || '';
					const at = { path: f.path, mode: f.mode, id };
					if (text === undefined) return { ...source!, ...at };
					const { crlf, bom } = f.style;
					const oid = oidOf(encode(text, { crlf, bom }));
					const own = oidOf(text);
					return { ...at, oid, text, crlf, bom, ...(own !== oid && { plain: own }) };
				});
				await store(repo, whole, have);
				files = whole.map(kept);
			}
			const known = p.there !== null || (x && x.folder === folder);
			if (folder && !known && tops.has(folder.toLowerCase()) && inTree(there.entries, folder)) {
				// somebody has made a folder of that name there
				const { title } = docsIn(r).find((d) => d.id === p.doc) ?? { title: folder };
				folder = freeFolder(title, tops);
			}
			if (lost.has(p.doc) || (!mine.has(p.doc) && folder === null)) {
				moves.push({ from: p.there, to: lost.has(p.doc) ? folder : null, files });
				if (!mine.has(p.doc)) continue;
			} else moves.push({ from: x && !base ? x.folder : p.there, to: folder, files });
			next.push({ ...p, folder, there: x?.folder ?? (lost.has(p.doc) ? null : p.there), files });
		}
		// (documents whose folder was found there, but that were never committed here)
		for (const x of done) {
			if (all.some((p) => p.doc === x.d.id)) continue;
			next.push({
				...{ repo: r.id, doc: x.d.id, folder: x.folder, there: x.folder },
				files: x.theirs.map((t) => kept({ ...t, id: x.ids.get(t) ?? '' }))
			});
		}
		const tree = putTree(
			repo,
			composed(
				there.entries,
				moves.filter((m) => m.from !== null || m.to !== null)
			),
			new Set([...here.trees, ...there.trees])
		);
		const site = nameOf(address(r.url));
		head = putCommit(repo, tree, [r.head!, r.remote!], authorOf(user), `Merge from ${site}`);
	}

	if (!may()) throw new Refused('You can’t write here any more.');
	try {
		db.transaction(() => {
			for (const { d, update, blobs } of done) {
				if (!db.query('SELECT 1 FROM documents WHERE id = ?').get(d.id)) continue;
				if (update) {
					const last = stateOf(d.id).seq;
					const named = db
						.query("SELECT 1 FROM marks WHERE doc = ? AND seq = ? AND kind = 'name'")
						.get(d.id, last);
					if (!named && isEdit(d.id, last)) setName(user.name, d.id, last, BEFORE);
					for (const hash of blobs)
						db.run('INSERT OR IGNORE INTO doc_blobs (doc, hash) VALUES (?, ?)', [d.id, hash]);
					append(d.id, user.name, update);
				}
			}
			for (const p of next) setPlace(p);
			setRepo(r.id, { head });
		})();
	} catch (e) {
		for (const { d } of done) forget(d.id); // what is in memory may be further than the database
		throw e;
	}
	await keepRefs(repoById(r.id)!);
}
const inTree = (entries: Entry[], folder: string) =>
	entries.some((e) => e.path?.split('/')[0].toLowerCase() === folder.toLowerCase());
/** The file here that this one was, though it isn't in the document any more. */
const idThere = (p: Place, t: Item) => p.files.find((k) => k.path === t.path)?.id ?? '';

/** The merged files as an edit of the document: only what differs, so that cursors stay. */
function edited({ doc, ours, merged }: Part, blobs: Map<string, string>) {
	const before = Y.encodeStateVector(doc);
	const ids = new Map<Item, string>();
	const used: string[] = [];
	const present = new Map(filesIn(doc).map((f) => [f.id, f]));
	doc.transact(() => {
		const stay = new Set(merged.map((f) => f.ours?.id));
		for (const o of ours) if (!stay.has(o.id)) removeFile(doc, o.id);
		for (const f of merged) {
			const { ours: o, theirs: t, is, path } = f;
			const text = typeof is === 'object' ? is.text : is === 'theirs' ? t!.text : undefined;
			const blob = is === 'theirs' && text === undefined ? blobs.get(t!.oid) : undefined;
			if (blob) used.push(blob);
			let id = o?.id;
			if (!id) id = blob ? addBlob(doc, path, blob) : addText(doc, path, text ?? '');
			else {
				const e = present.get(id);
				if (e && e.path !== path) rename(doc, id, path);
				if (text !== undefined && e?.text) rewrite(e.text, text);
				else if (text !== undefined) replaceFile(doc, id, { text });
				else if (blob && blob !== e?.blob) replaceFile(doc, id, { blob });
			}
			if (t) ids.set(t, id);
		}
	});
	const changed = !sameBytes(before, Y.encodeStateVector(doc)) || merged.length !== ours.length;
	const update = changed || removed(ours, merged) ? Y.encodeStateAsUpdate(doc, before) : null;
	doc.destroy();
	return { update, ids, blobs: used };
}
const sameBytes = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;
const removed = (ours: Item[], merged: Merged[]) => {
	const stay = new Set(merged.map((f) => f.ours));
	return ours.some((o) => !stay.has(o));
};

/** One file of the other side, to show it: only of what the last look has brought. */
export async function theirFile(r: Repo, doc: string, oid: string): Promise<Buffer | null> {
	const d = docsIn(r).find((d) => d.id === doc);
	if (!d || !/^[0-9a-f]{40}$/.test(oid) || !r.remote) return null;
	const p = placeFor(placesOf(r.id), r.id, doc);
	const folder = r.doc ? '' : (p.there ?? p.folder ?? folderName(d.title));
	const { entries } = await list(bare(r.id), r.remote);
	if (!within(entries, folder).some((e) => e.oid === oid)) return null;
	return (await read(bare(r.id), [oid])).get(oid) ?? null;
}
/** The documents in it, for those who have one of them open. */
export const docsOf = (r: Repo) => docsIn(r).map((d) => d.id);

// ---- at night ----

/** Packs them, and removes copies that belong to nothing. */
export async function tidyRepos() {
	if (!existsSync(GIT_DIR)) return;
	// what an older version has left, which knows nothing of repositories
	for (const { id } of db
		.query<{ id: string }, []>(
			`SELECT id FROM repos WHERE doc NOT IN (SELECT id FROM documents)
			 OR (owner LIKE 'team:%' AND substr(owner, 6) NOT IN (SELECT id FROM teams))`
		)
		.all())
		removeRepo(id);
	for (const id of readdirSync(GIT_DIR)) {
		const dir = join(GIT_DIR, basename(id));
		try {
			const r = repoById(id);
			if (!r) {
				if (statSync(dir).mtimeMs < Date.now() - 86_400_000)
					rmSync(dir, { recursive: true, force: true });
			} else if (existsSync(join(bare(id), 'HEAD')))
				await alone(id, async () => {
					await keepRefs(repoById(id) ?? r);
					await git(['gc', '--quiet', '--prune=2.weeks.ago'], { repo: bare(id), timeout: 600_000 });
				});
		} catch (e) {
			console.error(`repository ${id} not tidied`, e);
		}
	}
}
