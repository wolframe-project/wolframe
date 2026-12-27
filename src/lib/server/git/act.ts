// What the routes for Git share: who may use which repository, and actions that take longer than a
// request.
import { error } from '@sveltejs/kit';
import type { Choice, GitAnswer, GitDoing, GitDot, GitJob } from '#lib/git.ts';
import { access, need, Refused, type User } from '../access.ts';
import { info } from '../docs.ts';
import { tell } from '../here.ts';
import { object } from '../http.ts';
import { decides, teamKey } from '../teams.ts';
import {
	anything,
	commit,
	connect,
	shown,
	disconnect,
	docsOf,
	type For,
	look,
	pull,
	push,
	status,
	test,
	theirFile
} from './repo.ts';
import { GitError } from './run.ts';
import { ownRepo, type Repo, repoById, sharedRepo } from './store.ts';

type Event = {
	locals: { user: User };
	params: Partial<Record<string, string>>;
	request: Request;
	url: URL;
};
type Way = {
	user: User;
	/** Null: for all documents. */
	doc: string | null;
	for: For;
	/** The one that is used, connected and tested. */
	repo: Repo | null;
	/** One that is being connected. */
	pending: Repo | null;
	owner: boolean;
};

/** Which repository this is about, and what the user may do. A document's own is for everybody who
 *  can write in it; the one with all documents only for whoever decides about all of them, also when
 *  it is asked for from one document. */
export function way(event: Event): Way {
	const { user } = event.locals;
	if (event.params.id === undefined) {
		const team = event.url.searchParams.get('team');
		const owner = team === null ? user.name : teamKey(team);
		if (!decides(user.name, owner)) error(404, 'Not found');
		const r = sharedRepo(owner);
		return {
			...{ user, doc: null, for: { owner }, owner: true },
			repo: r?.branch ? r : null,
			pending: r?.branch ? null : r
		};
	}
	const doc = event.params.id;
	need(event, 'write');
	const owner = access(user.name, doc) === 'owner';
	const own = ownRepo(doc);
	const all = owner ? sharedRepo(info(user.name, doc)!.owner) : null;
	return {
		...{ user, doc, for: { doc }, owner },
		repo: own?.branch ? own : all?.branch ? all : null,
		pending: owner && own && !own.branch ? own : null
	};
}
const owning = (event: Event) => {
	const w = way(event);
	return w.owner ? w : error(403, 'Not allowed');
};

// ---- what takes longer ----

type Job = GitJob & {
	user: string;
	repo: string;
	over: Promise<void>;
	/** Somebody has the answer: it isn't kept for long any more, it can be large. */
	told?: true;
};
const jobs = new Map<string, Job>();
const KEPT = 10 * 60_000;
const KEPT_TOLD = 60_000;
/** What waits for other servers, for each user. */
const AT_ONCE = 5;
/** A proxy gives up after a minute. */
const PATIENCE = 20_000;

const running = (repo: string) =>
	[...jobs.values()].find((j) => j.repo === repo && !j.done && j.what !== 'look');

/** Goes on when the browser doesn't wait for it any more. */
function begin(user: User, r: Repo, what: GitDoing, act: () => Promise<unknown>): Job {
	const others = [...jobs.values()].filter(
		(j) => j.user === user.name && !j.done && j.what !== 'commit'
	);
	if (what !== 'commit' && others.length >= AT_ONCE)
		error(429, 'Too much at once. Try again in a moment.');
	const job: Job = {
		...{ job: crypto.randomUUID(), what, done: false, user: user.name, repo: r.id },
		over: Promise.resolve()
	};
	jobs.set(job.job, job);
	job.over = act()
		.then(
			(result) => void (job.result = result ?? null),
			(e) => {
				if (!(e instanceof Refused)) console.error(e);
				job.failed = {
					message: e instanceof Refused ? e.message : 'That didn’t work.',
					fault: e instanceof GitError ? e.fault : 'other'
				};
			}
		)
		.then(() => {
			job.done = true;
			setTimeout(() => jobs.delete(job.job), KEPT).unref();
			said(r.id);
		});
	return job;
}
async function answer(job: Job, patience = PATIENCE): Promise<Response> {
	let t: ReturnType<typeof setTimeout>;
	await Promise.race([job.over, new Promise((ok) => (t = setTimeout(ok, patience)))]);
	clearTimeout(t!);
	if (job.done && !job.told) {
		job.told = true;
		setTimeout(() => jobs.delete(job.job), KEPT_TOLD).unref();
	}
	const { job: id, what, done, result, failed } = job;
	return Response.json({ job: id, what, done, result, failed } satisfies GitJob);
}
/** Many can open the window at once, and one look is enough for all of them. */
const looks = new Map<string, Promise<unknown>>();
function lookOnce(id: string) {
	const is = looks.get(id) ?? look(id).finally(() => looks.delete(id));
	looks.set(id, is);
	return is;
}
/** Those who have one of its documents open ask again whether something waits. */
function said(id: string) {
	const r = repoById(id);
	for (const doc of r ? docsOf(r) : [])
		tell(doc, 'git', null, undefined, (user) => {
			const role = access(user, doc);
			return role === 'owner' || (role === 'write' && !!r!.doc);
		});
}

// ---- the routes ----

const fresh = { headers: { 'cache-control': 'no-store' } };

export async function show(event: Event): Promise<Response> {
	const { doc, repo, pending, owner } = way(event);
	if (event.url.searchParams.has('dot'))
		return Response.json(
			{
				connected: !!repo,
				waits: !!repo && !!doc && (await anything(repo, doc)),
				owner
			} satisfies GitDot,
			fresh
		);
	const answer: GitAnswer = {
		state: repo && {
			...(await status(repo, doc ?? undefined)),
			busy: running(repo.id)?.what ?? null
		},
		pending: pending && shown(pending),
		owner
	};
	return Response.json(answer, fresh);
}

/** Connecting asks a server that the user names: not too often. */
const OFTEN = 10;
const asked = new Map<string, number[]>();
function notTooOften(user: string) {
	const recent = (asked.get(user) ?? []).filter((t) => t > Date.now() - 60_000);
	if (recent.length >= OFTEN) error(429, 'Too many tries. Try again in a minute.');
	asked.set(user, [...recent, Date.now()]);
}
export async function join(event: Event): Promise<Response> {
	const { url } = await object(event.request, 10_000);
	const w = owning(event);
	notTooOften(w.user.name);
	try {
		return Response.json(shown(await connect(w.user.name, w.for, String(url ?? ''))));
	} catch (e) {
		if (e instanceof Refused) error(409, e.message);
		throw e;
	}
}
export async function leave(event: Event): Promise<Response> {
	const w = owning(event);
	const own = 'doc' in w.for ? ownRepo(w.for.doc) : sharedRepo(w.for.owner);
	if (!own) error(404, 'Not found');
	const docs = docsOf(own);
	await disconnect(own.id);
	for (const doc of docs) tell(doc, 'git', null, undefined, (user) => access(user, doc) !== 'read');
	return Response.json({});
}

const CHOICES: unknown[] = ['ours', 'theirs', 'both'];
export async function act(event: Event): Promise<Response> {
	const said = await object(event.request, 5 * 2 ** 20);
	const { what } = event.params;
	if (what === 'test') {
		const w = owning(event);
		const r = w.pending ?? w.repo ?? error(404, 'Not found');
		notTooOften(w.user.name);
		const compared = typeof said.fingerprint === 'string' ? said.fingerprint : undefined;
		return answer(begin(w.user, r, 'test', () => test(r.id, compared)));
	}
	const { repo, doc, user } = way(event);
	if (!repo) error(404, 'Not found');
	const run = (what: GitDoing, fn: () => Promise<unknown>) => answer(begin(user, repo, what, fn));
	/** Still the same, right before it is done: it may have waited for a while. */
	const may = () => {
		try {
			return way(event).repo?.id === repo.id;
		} catch {
			return false;
		}
	};
	if (what === 'look') return run(what, () => lookOnce(repo.id));
	if (what === 'push') return run(what, () => push(repo.id, may));
	if (what === 'commit') {
		const message = String(said.message ?? '');
		return run(what, () => commit(repo.id, user, message, doc ? [doc] : undefined, may));
	}
	if (what !== 'pull') error(404, 'Not found');
	if (said.at === undefined) return run(what, () => pull(repo.id, user));
	const choices = Object.fromEntries(
		Object.entries((said.choices ?? {}) as Record<string, unknown>).filter(([, c]) =>
			CHOICES.includes(c)
		)
	) as Record<string, Choice>;
	return run(what, () => pull(repo.id, user, { at: String(said.at), choices, may }));
}

/** How a job goes on, or a picture of the other side. */
export async function ask(event: Event): Promise<Response> {
	const { url, params } = event;
	const w = way(event);
	if (params.what === 'job') {
		const job = jobs.get(url.searchParams.get('id') ?? '');
		if (!job || job.user !== w.user.name) error(404, 'Not found');
		return answer(job);
	}
	if (params.what !== 'file' || !w.repo) error(404, 'Not found');
	const doc = url.searchParams.get('doc') ?? w.doc ?? '';
	// (a document's own repository has only that one)
	const bytes = await theirFile(w.repo, doc, url.searchParams.get('blob') ?? '');
	if (!bytes) error(404, 'Not found');
	return new Response(new Uint8Array(bytes), {
		headers: {
			// only bytes, as for uploaded files
			'content-type': 'application/octet-stream',
			'content-security-policy': "default-src 'none'; sandbox",
			'x-content-type-options': 'nosniff',
			'cache-control': 'private, max-age=3600'
		}
	});
}
