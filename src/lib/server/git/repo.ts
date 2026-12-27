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
import { append, filesOf, forget, isLoaded, state as stateOf } from '../docs.ts';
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
	putAll,
	putFiles,
	putTree,
	read
} from './objects.ts';
import { alone, git, GIT_DIR, GitError, tool } from './run.ts';
import {
	addRepo,
	dirOf,
	dropBefore,
	type Kept,
	ownRepo,
	type Place,
	placesAt,
	removeRepo,
	type Repo,
	repoById,
	setPoint,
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
	followed,
	folderName,
	freeFolder,
	type Item,
	items,
	kept,
	live,
	type Live,
	type Moved,
	pair,
	same,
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
	if (r.head && !placesAt(id, r.head)) startOver(id);
	for (const c of [r.head, r.remote])
		if (c && (await git(['cat-file', '-e', `${c}^{commit}`], { repo, fine: () => true })).code)
			startOver(id);
	return repoById(id)!;
}

/** What was restored from a backup may lack all of it. */
const intact = (id: string) =>
	existsSync(join(bare(id), 'HEAD')) && existsSync(join(dirOf(id), 'key'));
/** Disconnected, or the document is gone, while something was running. */
const still = (id: string) => {
	if (!repoById(id)) throw new Refused('It isn’t connected any more.');
};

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
			...{ repo, env, timeout: ASKING }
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

/** At once: what is running for it ends. */
export function disconnect(id: string) {
	removeRepo(id);
	return alone(id, async () => removeRepo(id)); // (what has ended last may have left something)
}

/** Only for a list of branches. */
const ASKING = 40_000;
/** What the other side has now. Changes nothing here. */
async function fetch(r: Repo) {
	const repo = bare(r.id);
	const { url, env } = await wire(r);
	const from = `refs/heads/${r.branch}`;
	let remote: string | null = null;
	const { out } = await git(['ls-remote', url, from], { repo, env, timeout: ASKING });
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
/** What was committed last. */
const placesOf = (r: Repo): Place[] => placesAt(r.id, r.head) ?? [];
const placeIn = (all: Place[] | null, doc: string) => all?.find((p) => p.doc === doc);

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
			...['log', '-z', `--max-count=${most}`, '--format=%H%x00%an%x00%cI%x00%s'],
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
	const all = out.toString().split('\0');
	return Array.from({ length: Math.floor(all.length / 4) }, (_, i) => {
		const [id, who, at, message] = all.slice(i * 4, i * 4 + 4);
		return {
			id,
			message: message.slice(0, 200),
			who: who.slice(0, 100),
			at: dated(at),
			pushed: !mine.has(id)
		};
	});
}
/** Anything can stand in a commit, also no date. */
const dated = (at: string) => {
	const d = new Date(at);
	return (isNaN(+d) ? new Date(0) : d).toISOString();
};

const byTitle = (a: { title: string }, b: { title: string }) =>
	a.title.localeCompare(b.title, 'en');
/** What of the document isn't kept out by something else in the repository. */
const isOut = (f: Live, out: Place['out']) =>
	!!out?.some((o) => o.id === f.id && o.path === f.path);
const inside = (files: Live[], p?: Place) =>
	p?.out?.length ? files.filter((f) => !isOut(f, p.out)) : files;

/** What waits in one document. */
async function waits(r: Repo, all: Place[], d: Doc) {
	const p = placeIn(all, d.id);
	const loaded = isLoaded(d.id);
	const now = live(d.id);
	if (!loaded) forget(d.id); // of all documents of somebody that would be a lot
	const large: string[] = [];
	const files = changes(p?.files ?? [], await items(inside(now, p), p?.files ?? [], large));
	const left = [
		...now.filter((f) => !committable(f.path) || isOut(f, p?.out)).map((f) => f.path),
		...large
	];
	return { p, left, files, title: !r.doc && !!p && !fits(p.folder, d.title) };
}
/** Only for the dot: is there something to commit or push? */
export async function anything(r: Repo, doc: string): Promise<boolean> {
	const d = docsIn(r).find((d) => d.id === doc);
	if (!d) return false;
	const { files, title } = await waits(r, placesOf(r), d);
	return files.length > 0 || title || (await apart(r))[0] > 0;
}
const breathe = () => new Promise((ok) => setImmediate(ok));

/** Of one document, or without `doc` of all. */
export async function status(r: Repo, doc?: string): Promise<Omit<GitState, 'busy'>> {
	if (!intact(r.id)) r = await alone(r.id, () => ready(r.id));
	try {
		return await stateNow(r, doc);
	} catch (e) {
		if (!(e instanceof GitError)) throw e;
		// something is missing in the copy: once more with what can be made again
		return stateNow(await alone(r.id, () => ready(r.id)), doc);
	}
}
async function stateNow(r: Repo, doc?: string): Promise<Omit<GitState, 'busy'>> {
	const all = placesOf(r);
	const mine = docsIn(r);
	const out = {
		...{ files: [] as GitFile[], docs: [] as GitDoc[], left: [] as string[], title: false },
		folder: null as string | null
	};
	for (const d of mine) {
		if (doc ? d.id !== doc : d.deleted) continue;
		if (!doc) await breathe();
		const w = await waits(r, all, d);
		out.left.push(...w.left);
		if (doc) Object.assign(out, { files: w.files, title: w.title, folder: w.p?.folder ?? null });
		else if (w.files.length || w.title)
			out.docs.push({
				...{ doc: d.id, title: d.title, files: w.files.length },
				kind: !w.p ? 'new' : w.files.length ? 'changed' : 'title'
			});
	}
	out.docs.sort(byTitle);
	if (!doc)
		for (const p of all)
			if (!mine.some((d) => d.id === p.doc))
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
	await putAll(
		repo,
		fresh.flatMap((f) => (f.text === undefined ? [] : [{ oid: f.oid, bytes: () => textOf(f) }]))
	);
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

/** Asked again right before something is changed: it may have waited, and who may do what changes. */
type May = () => boolean;
const asked = (may: May) => {
	if (!may()) throw new Refused('You can’t write here any more.');
};

/** Commits the files of these documents as they are now; without `docs` of all that have changed. */
export const commit = (
	id: string,
	user: User,
	message: string,
	docs?: string[],
	may: May = () => true
) =>
	alone(id, async () => {
		if (!message.trim()) throw new Refused('A commit needs a few words about what has changed.');
		const r = connected(await ready(id));
		const repo = bare(id);
		const { entries, trees } = await list(repo, r.head);
		const all = placesOf(r);
		const mine = docsIn(r);
		const moves: Moved[] = [];
		const next = new Map(all.map((p) => [p.doc, p]));
		const gone = docs ? [] : all.filter((p) => !mine.some((d) => d.id === p.doc));
		const taken = topNames(
			entries,
			all.map((p) => p.folder)
		);
		for (const p of all) if (!gone.includes(p)) taken.add(p.folder.toLowerCase());
		const have = new Set(entries.map((e) => e.oid));
		for (const d of mine) {
			if (docs ? !docs.includes(d.id) : d.deleted) continue;
			await breathe();
			const p = placeIn(all, d.id);
			const last = p?.files ?? [];
			const loaded = isLoaded(d.id);
			const now = await items(inside(live(d.id), p), last);
			if (!loaded) forget(d.id);
			let folder = r.doc ? '' : p?.folder;
			if (folder === undefined || (!r.doc && !fits(folder, d.title))) {
				if (folder) taken.delete(folder.toLowerCase());
				folder = freeFolder(d.title, taken);
			}
			if (folder === p?.folder && !changes(last, now).length) continue;
			await store(repo, now, have);
			moves.push({ from: p?.folder ?? null, to: folder, files: now });
			next.set(d.id, { ...p, doc: d.id, folder, files: now.map(kept) });
		}
		for (const p of gone) {
			moves.push({ from: p.folder, to: null, files: [] });
			next.delete(p.doc);
		}
		const tree = await putTree(repo, composed(entries, moves), trees);
		const before = r.head
			? (await git(['rev-parse', `${r.head}^{tree}`], { repo })).out.toString().trim()
			: put(repo, '', 'tree');
		if (tree === before && !(gone.length && r.head))
			throw new Refused('There is nothing to commit.');
		still(id);
		asked(may);
		const head =
			tree === before
				? r.head!
				: putCommit(repo, tree, r.head ? [r.head] : [], authorOf(user), message.slice(0, 5000));
		db.transaction(() => {
			setPoint(id, head, [...next.values()]);
			setRepo(id, { head });
		})();
		await keepRefs(repoById(id));
	});
/** So that `gc` keeps what the database knows. */
async function keepRefs(r: Repo | null) {
	if (!r) return;
	const repo = bare(r.id);
	if (r.head) await git(['update-ref', MINE, r.head], { repo });
	if (r.remote) await git(['update-ref', THEIRS, r.remote], { repo });
}

export const push = (id: string, may: May = () => true) =>
	alone(id, async () => {
		const r = connected(await ready(id));
		if (!r.head) throw new Refused('There is nothing to push.');
		const { url, env } = await wire(r);
		asked(may);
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
			dropBefore(id, r.head!);
		})();
		await keepRefs(repoById(id));
	});

// ---- pulling ----

const isIn = async (repo: string, older: string, newer: string) =>
	!(await git(['merge-base', '--is-ancestor', older, newer], { repo, fine: (c) => c === 1 })).code;
/** With the ids of the files in the document that they were. */
const withIds = (all: Item[], known: Kept[] = []) => {
	const ids = new Map(known.map((k) => [k.path, k.id]));
	for (const x of all) x.id = ids.get(x.path) ?? '';
	return all;
};

type Part = {
	d: Doc;
	/** Its folder there. */
	folder: string;
	/** What both sides had last. */
	last?: Place;
	/** As it was when this was worked out. */
	doc: Y.Doc;
	ours: Item[];
	theirs: Item[];
	merged: Merged[];
	/** The same without what isn't committed here, if there was nothing to choose. */
	clean: Merged[] | null;
	/** Files that stay as they are, and out of Git: see `Place`. */
	out: NonNullable<Place['out']>;
};
/** Somebody has written in a file that was about to go: it has to be worked out once more. */
class Again extends Error {}

/** The first step of a pull only says what it would do. With `choices` it is done, if they are enough:
 *  somebody may have written meanwhile, then there can be new places. `at` is the commit that was
 *  shown, `may` is asked right before anything is changed. */
export const pull = (
	id: string,
	user: User,
	go?: { at: string; choices: Record<string, Choice>; may: May }
) =>
	alone(id, async (): Promise<GitPull> => {
		const r = connected(await ready(id));
		if (!go) await fetch(r);
		for (let tries = 0; ; tries++) {
			try {
				return await pullOnce(repoById(id) ?? r, user, go);
			} catch (e) {
				if (!(e instanceof Again)) throw e;
				if (tries > 5)
					throw new Refused('Somebody is writing in a file that Git has deleted. Try again later.');
			}
		}
	});

async function pullOnce(
	r: Repo,
	user: User,
	go?: { at: string; choices: Record<string, Choice>; may: May }
): Promise<GitPull> {
	still(r.id);
	const repo = bare(r.id);
	const { head, remote } = r;
	const nothing: GitPull = {
		...{ at: remote ?? '', commits: [], changes: [], places: [], left: [], done: false }
	};
	if (go && go.at !== remote)
		throw new GitError('The repository has changed. Please pull again.', 'changed');
	if (!remote || remote === head || (head && (await isIn(repo, remote, head)))) return nothing;

	const here = placesOf(r);
	const met = head
		? (await git(['merge-base', head, remote], { repo, fine: (c) => c === 1 })).out
				.toString()
				.trim()
				.slice(0, 40)
		: '';
	// What both sides had last. If it isn't known which file was which there, it counts as if they had
	// nothing in common: then everything that differs is asked, and nothing is guessed.
	const before = placesAt(r.id, met);
	const base = before && met;
	const onward = !head || base === head;
	const [wasThere, isHere, isThere] = [
		await list(repo, base),
		await list(repo, head),
		await list(repo, remote)
	];
	const mine = docsIn(r);
	const folders = r.doc || before ? null : await foldersFor(mine, here, isThere.entries);
	const parts: Part[] = [];
	const lost = new Set<string>(); // documents whose folder was deleted there
	const result: GitPull = { ...nothing, changes: [], places: [], left: [] };
	result.commits = await commits(r, [remote, ...(head ? [`^${head}`] : [])], 100);
	const lastBy = await whoChanged(repo, base ?? '', remote);
	const sum = (l: Entry[]) => l.map((e) => `${e.mode} ${e.oid} ${e.path}`).join('\0');

	for (const d of mine) {
		await breathe();
		const [last, now] = [placeIn(before, d.id), placeIn(here, d.id)];
		const folder = r.doc ? '' : folders ? folders.get(d.id) : last?.folder;
		if (folder === undefined) continue;
		const b = within(wasThere.entries, last?.folder).held;
		const { held: t, others } = within(isThere.entries, folder);
		if (!t.length && !b.some((e) => others.has(e.path))) {
			if (b.length) lost.add(d.id);
			continue; // (its files stay here)
		}
		result.left.push(...others);

		// files that a document can't hold any more stay in both places as they are
		const loaded = isLoaded(d.id);
		const files = live(d.id);
		const wasOut = (now ?? last)?.out ?? [];
		const was = pair(last?.files ?? [], files);
		const out = files
			.filter(
				(f) =>
					others.has(f.path) &&
					(isOut(f, wasOut) || [...was].some(([k, x]) => x === f && others.has(k.path)))
			)
			.map(({ id, path }) => ({ id, path }));
		if (sum(b) === sum(t) && out.length === wasOut.length) {
			if (!loaded) forget(d.id);
			continue;
		}
		if (t.length > MAX_FILES || t.reduce((n, e) => n + e.size, 0) > MAX_BYTES)
			throw new GitError('It has more files than a document can hold.', 'large');
		const known = [...(last?.files ?? []), ...(now?.files ?? [])];
		// (now, in one go: what comes after this is put on top by Yjs, wherever somebody writes)
		const doc = new Y.Doc();
		Y.applyUpdate(doc, stateOf(d.id).update);
		if (!loaded) forget(d.id);

		const bases = withIds(await described(repo, b, known), last?.files).filter(
			(x) => !others.has(x.path)
		);
		const theirs = await described(repo, t, known);
		const ours = await items(
			files.filter((f) => !isOut(f, out)),
			(now ?? last)?.files ?? []
		);
		const [oursOf, theirsOf] = [pair(bases, ours), followed(bases, theirs)];
		const both = { doc: d.id, base: bases, theirs, theirsOf: (x: Item) => theirsOf.get(x) };
		const m = await merge(repo, {
			...both,
			...{ ours, oursOf: (x) => oursOf.get(x), choices: go?.choices }
		});
		let clean: Merged[] | null = null;
		if (!onward) {
			// (one that wasn't in our last commit is as both had it)
			const then = now
				? withIds(await described(repo, within(isHere.entries, now.folder).held, known), now.files)
				: bases.map((x) => ({ ...x }));
			const committed = then.filter((x) => !x.id || !out.some((o) => o.id === x.id));
			const thenOf = pair(bases, committed);
			const c = await merge(repo, {
				...both,
				...{ ours: committed, oursOf: (x) => thenOf.get(x) }
			});
			if (!c.places.length) clean = c.files;
		}
		parts.push({ d, folder, last, doc, ours, theirs, merged: m.files, clean, out });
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
	}
	result.changes.sort(byTitle);
	result.places.sort(byTitle); // (those of one document stay in their order)
	if (!go || result.places.some((p) => !p.choice)) return result;

	// ---- from here on it is done ----
	await apply(r, user, { parts, lost, mine, here, before, isHere, isThere, onward }, go.may);
	return { ...result, done: true };
}

/** Both sides know nothing of each other yet: folders are found by the title. If there are several of
 *  that name, the one with the same files is it, or two documents would be mixed. */
async function foldersFor(mine: Doc[], here: Place[], entries: Entry[]) {
	const out = new Map<string, string>();
	const tops = new Set(
		entries.flatMap((e) => (e.path?.includes('/') ? [e.path.split('/')[0]] : []))
	);
	const taken = new Set<string>();
	for (const p of here) {
		taken.add(p.folder);
		if (tops.has(p.folder)) out.set(p.doc, p.folder);
	}
	const free = [...tops].filter((t) => !taken.has(t));
	const all: { doc: string; folder: string; equal: number; named: number; exact: boolean }[] = [];
	for (const d of mine) {
		if (placeIn(here, d.id)) continue;
		const fitting = free.filter((f) => fits(f, d.title));
		if (!fitting.length) continue;
		await breathe();
		const loaded = isLoaded(d.id);
		const files = await items(live(d.id), []);
		if (!loaded) forget(d.id);
		for (const folder of fitting) {
			const there = new Map(within(entries, folder).held.map((e) => [e.path, e.oid]));
			all.push({
				...{ doc: d.id, folder, exact: folder === folderName(d.title) },
				equal: files.filter((f) => there.get(f.path) === f.oid).length,
				named: files.filter((f) => there.has(f.path)).length
			});
		}
	}
	all.sort((a, b) => b.equal - a.equal || +b.exact - +a.exact || b.named - a.named);
	for (const { doc, folder, equal, exact } of all) {
		if (out.has(doc) || taken.has(folder) || !(equal || exact)) continue;
		out.set(doc, folder);
		taken.add(folder);
	}
	return out;
}

/** Who last changed each path on the way from one commit to another. */
async function whoChanged(repo: string, base: string, to: string) {
	const mark = crypto.randomUUID(); // (names of people and files can be anything else)
	const { out } = await git(
		[
			...['log', '-z', '--max-count=500', '--name-only', '--no-renames'],
			...[`--format=${mark}%cI %an`, to, ...(base ? [`^${base}`] : [])]
		],
		{ repo }
	);
	const all = new Map<string, { who: string; at: string }>();
	for (const c of out.toString().split(mark).slice(1)) {
		const [head, ...paths] = c.split(/[\0\n]/);
		const [at, who] = [head.slice(0, head.indexOf(' ')), head.slice(head.indexOf(' ') + 1)];
		for (const p of paths)
			if (p && !all.has(p)) all.set(p, { who: who.slice(0, 100), at: dated(at) });
	}
	return all;
}

type Sides = {
	parts: Part[];
	lost: Set<string>;
	mine: Doc[];
	/** What our last commit has, and the last one of both. */
	here: Place[];
	before: Place[] | null;
	isHere: Awaited<ReturnType<typeof list>>;
	isThere: Awaited<ReturnType<typeof list>>;
	onward: boolean;
};
async function apply(
	r: Repo,
	user: User,
	{ parts, lost, mine, here, before, isHere, isThere, onward }: Sides,
	may: May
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

	// what their commit has of each document
	const there: Place[] = done.map(({ d, folder, last, theirs, ids, out }) => {
		const known = new Map(last?.files.map((k) => [k.path, k.id]));
		return {
			...{ doc: d.id, folder, ...(out.length && { out }) },
			files: theirs.map((t) => kept({ ...t, id: ids.get(t) ?? known.get(t.path) ?? '' }))
		};
	});
	/** Documents that aren't in this repository any more, but whose folder was changed there. */
	const theirsNow = new Set<string>();
	for (const p of before ?? []) {
		if (lost.has(p.doc) || placeIn(there, p.doc)) continue;
		const { held } = within(isThere.entries, p.folder);
		const same_ =
			held.length === p.files.length &&
			held.every((e) => p.files.some((k) => k.path === e.path && k.oid === e.oid));
		if (same_) there.push(p);
		else if (held.length) {
			theirsNow.add(p.doc);
			const files = withIds(await described(repo, held, p.files, false), p.files).map(kept);
			there.push({ ...p, files });
		}
	}

	// the commit both sides meet in
	let head = r.remote!;
	let next = there;
	if (!onward) {
		next = [];
		const have = new Set([...isHere.entries, ...isThere.entries].map((e) => e.oid));
		const moves: Moved[] = [];
		const tops = topNames(
			isThere.entries,
			there.map((p) => p.folder)
		);
		for (const p of here) tops.add(p.folder.toLowerCase());
		for (const p of here) {
			const d = mine.find((d) => d.id === p.doc);
			const x = done.find((x) => x.d.id === p.doc);
			const other = placeIn(there, p.doc);
			if (!d && other) {
				// not ours to decide about any more: as it is there, until the next commit
				next.push(other);
				continue;
			}
			let { folder, files } = p;
			if (x) {
				const whole = (x.clean ?? x.merged).map((f) => asCommitted(f, x.ids));
				await store(repo, whole, have);
				files = whole.map(kept);
			}
			const from = other?.folder ?? null;
			if (folder && folder !== from && inTree(isThere.entries, folder))
				// somebody has made a folder of that name there
				folder = freeFolder(d?.title ?? folder, tops);
			moves.push({ from, to: folder, files });
			const out = x ? x.out : p.out;
			next.push({ doc: p.doc, folder, files, ...(out?.length && { out }) });
		}
		for (const p of there) {
			if (placeIn(here, p.doc)) continue;
			// found there, or back in this repository: as it is there. Taken out here and not changed
			// there: it goes. Taken out here and changed there: nobody's work is deleted
			if (done.some((x) => x.d.id === p.doc)) next.push(p);
			else if (!theirsNow.has(p.doc)) moves.push({ from: p.folder, to: null, files: [] });
		}
		const tree = await putTree(
			repo,
			composed(isThere.entries, moves),
			new Set([...isHere.trees, ...isThere.trees])
		);
		const site = nameOf(address(r.url));
		still(r.id);
		head = putCommit(repo, tree, [r.head!, r.remote!], authorOf(user), `Merge from ${site}`);
	}

	still(r.id);
	asked(may);
	const now_ = new Set(docsIn(r).map((d) => d.id));
	if (done.some((x) => !now_.has(x.d.id)))
		throw new GitError(
			'A document has left this repository meanwhile. Please pull again.',
			'changed'
		);
	for (const x of done) if (touchedMeanwhile(x)) throw new Again();
	try {
		db.transaction(() => {
			for (const { d, update, blobs } of done) {
				if (!update) continue;
				const last = stateOf(d.id).seq;
				const named = db
					.query("SELECT 1 FROM marks WHERE doc = ? AND seq = ? AND kind = 'name'")
					.get(d.id, last);
				if (!named && isEdit(d.id, last)) setName(user.name, d.id, last, BEFORE);
				for (const hash of blobs)
					db.run('INSERT OR IGNORE INTO doc_blobs (doc, hash) VALUES (?, ?)', [d.id, hash]);
				append(d.id, user.name, update);
			}
			setPoint(r.id, r.remote!, there);
			if (head !== r.remote) setPoint(r.id, head, next);
			dropBefore(r.id, r.remote!);
			setRepo(r.id, { head });
		})();
	} catch (e) {
		for (const { d } of done) forget(d.id); // what is in memory may be further than the database
		throw e;
	}
	await keepRefs(repoById(r.id));
}
/** A merged file as it goes into the commit. */
function asCommitted(f: Merged, ids: Map<Item, string>): Item {
	const at = {
		path: f.path,
		mode: f.mode,
		id: f.ours?.id || (f.theirs && ids.get(f.theirs)) || ''
	};
	const source = typeof f.is === 'object' ? null : f[f.is]!;
	// (its very bytes, if there is a file with these contents: line ends can be mixed)
	if (source && (source.text === undefined || same(source, f.style)))
		return { ...(source.text === undefined ? source : f.style), ...at };
	const text = typeof f.is === 'object' ? f.is.text : source!.text!;
	if (text === f.style.text) return { ...f.style, ...at };
	const { crlf, bom } = f.style;
	const oid = oidOf(encode(text, { crlf, bom }));
	const own = oidOf(text);
	return { ...at, oid, text, crlf, bom, ...(own !== oid && { plain: own }) };
}
const inTree = (entries: Entry[], folder: string) =>
	entries.some((e) => e.path?.split('/')[0].toLowerCase() === folder.toLowerCase());
/** Is there something new in a text that goes? Everything else is put together by Yjs. */
function touchedMeanwhile({ d, going }: { d: Doc; going: Item[] }) {
	if (!going.length) return false;
	const now = new Map(filesOf(d.id).map((f) => [f.id, f]));
	return going.some((o) => {
		const f = now.get(o.id);
		// (a picture that hasn't arrived here is only known by what it was)
		return !!f && (f.text ? f.text.toString() !== o.text : !!o.blob && f.blob !== o.blob);
	});
}

/** The merged files as an edit of the document: only what differs, so that cursors stay. */
function edited({ doc, ours, merged }: Part, blobs: Map<string, string>) {
	/** Of these the contents go. */
	const going: Item[] = [];
	const before = Y.encodeStateVector(doc);
	const ids = new Map<Item, string>();
	const used: string[] = [];
	const present = new Map(filesIn(doc).map((f) => [f.id, f]));
	doc.transact(() => {
		const stay = new Set(merged.map((f) => f.ours?.id));
		for (const o of ours)
			if (!stay.has(o.id)) {
				removeFile(doc, o.id);
				going.push(o);
			}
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
				else if (text !== undefined || (blob && blob !== e?.blob)) {
					replaceFile(doc, id, text !== undefined ? { text } : { blob: blob! });
					going.push(o!);
				}
			}
			if (t) ids.set(t, id);
		}
	});
	const changed = !sameBytes(before, Y.encodeStateVector(doc)) || merged.length !== ours.length;
	const update = changed || removed(ours, merged) ? Y.encodeStateAsUpdate(doc, before) : null;
	doc.destroy();
	return { update, ids, blobs: used, going };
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
	// (whoever may use a repository may see all of it)
	const { entries } = await list(bare(r.id), r.remote);
	if (!entries.some((e) => e.oid === oid && e.type === 'blob' && e.size <= MAX_BYTES / 4))
		return null;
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
