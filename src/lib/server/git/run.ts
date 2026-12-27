// Runs `git` and `ssh`: with a list of arguments, never through a shell, without any settings of the
// machine, and never for long.
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Refused } from '../access.ts';
import { DATA_DIR } from '../db.ts';

const MB = 2 ** 20;
export const GIT_DIR = resolve(DATA_DIR, 'git');
const LONGEST = 120_000;
/** Of an answer. */
const MOST = 64 * MB;
/** Blocks of 512 bytes (in some shells 1024): no file gets larger than 1 GB, or 2. */
const FILE_BLOCKS = 2 ** 21;
/** Kilobytes, where the system knows such a limit (Linux). Should the memory still run out, it is to
 *  be `git` that has to end, not this server: that is what the 1000 is for. */
const MEMORY = 2 ** 20;
const LIMITS = `ulimit -f ${FILE_BLOCKS} 2>/dev/null; ulimit -v ${MEMORY} 2>/dev/null; { echo 1000 >/proc/self/oom_score_adj; } 2>/dev/null`;

/** What can go wrong between here and there; the browser shows some of it in its own way. */
export type Fault =
	| ('key' | 'readonly' | 'host' | 'away' | 'behind' | 'large' | 'other')
	/** What was shown isn't so any more. */
	| 'changed';
export class GitError extends Refused {
	constructor(
		message: string,
		readonly fault: Fault = 'other'
	) {
		super(message);
	}
}

const SETTINGS = Object.entries({
	'core.hooksPath': '/dev/null',
	'core.fsmonitor': 'false',
	'core.attributesFile': '/dev/null',
	'core.bigFileThreshold': '16m',
	'core.deltaBaseCacheLimit': '32m',
	'core.packedGitWindowSize': '16m',
	'core.packedGitLimit': '256m',
	'protocol.allow': 'never',
	'protocol.ssh.allow': 'always',
	'fetch.recurseSubmodules': 'false',
	'push.recurseSubmodules': 'no',
	'gc.auto': '0',
	'maintenance.auto': 'false',
	// the server is small
	'pack.threads': '1',
	'pack.windowMemory': '32m',
	'credential.helper': ''
}).flatMap(([k, v]) => ['-c', `${k}=${v}`]);

const running = new Map<ChildProcess, { dir: string; stop: (e: GitError) => void }>();
/** With all it has started: `git` has `ssh` do the talking. */
function kill(p: ChildProcess) {
	try {
		process.kill(-p.pid!, 'SIGKILL');
	} catch {
		p.kill('SIGKILL');
	}
}
process.on('exit', () => [...running.keys()].forEach(kill));
/** Ends what is running for a repository that isn't connected any more. */
export function stopIn(dir: string) {
	for (const r of running.values())
		if (r.dir.startsWith(dir)) r.stop(new GitError('It isn’t connected any more.'));
}

// The server is small, and others may be slow: so many commands at once, those that wait for another
// server in a lane of their own.
const lanes = (free: number) => {
	const waiting: (() => void)[] = [];
	return async <T>(act: () => Promise<T>): Promise<T> => {
		if (free) free--;
		else await new Promise<void>((ok) => waiting.push(ok));
		try {
			return await act();
		} finally {
			const next = waiting.shift();
			if (next) next();
			else free++;
		}
	};
};
const here = lanes(2);
const far = lanes(6);
const FAR = ['ls-remote', 'fetch', 'push', 'ssh-keyscan'];

type Options = {
	/** The bare repository. */
	repo?: string;
	input?: string | Uint8Array;
	env?: Record<string, string>;
	timeout?: number;
	/** Bytes of the answer. */
	most?: number;
	/** Exit codes that aren't failures. */
	fine?: (code: number) => boolean;
};
export type Ran = { code: number; out: Buffer; err: string };

async function start(command: string, args: string[], o: Options): Promise<Ran> {
	const act = () => {
		// (it has waited for its turn, and the repository is gone)
		if (o.repo && !existsSync(o.repo)) throw new GitError('It isn’t connected any more.');
		return once(command, args, o);
	};
	const r = await (FAR.some((x) => x === command || args.includes(x)) ? far : here)(async () =>
		act()
	);
	if (r.code === 127) throw new GitError('Git isn’t installed on this server.');
	return r;
}
function once(command: string, args: string[], o: Options): Promise<Ran> {
	mkdirSync(GIT_DIR, { recursive: true, mode: 0o700 });
	return new Promise((done, fail) => {
		// (`sh` only sets the limit: the arguments aren't read by it)
		const p = spawn('/bin/sh', ['-c', `${LIMITS}; exec "$0" "$@"`, command, ...args], {
			cwd: o.repo ?? GIT_DIR,
			detached: true, // a group of its own, to end it as one
			env: {
				PATH: process.env.PATH,
				HOME: '/nonexistent',
				LC_ALL: 'C',
				TZ: 'UTC',
				GIT_CONFIG_NOSYSTEM: '1',
				GIT_CONFIG_GLOBAL: '/dev/null',
				GIT_ATTR_NOSYSTEM: '1',
				GIT_TERMINAL_PROMPT: '0',
				GIT_ALLOW_PROTOCOL: 'ssh',
				GIT_NO_REPLACE_OBJECTS: '1',
				GIT_LITERAL_PATHSPECS: '1',
				...(o.repo && { GIT_DIR: o.repo }),
				...o.env
			}
		});
		const out: Buffer[] = [];
		let [size, err, why] = [0, '', null as GitError | null];
		const stop = (e: GitError) => {
			why ??= e;
			kill(p);
		};
		running.set(p, { dir: o.repo ?? '', stop });
		const timer = setTimeout(
			() => stop(new GitError('It took too long, and was given up.', 'away')),
			o.timeout ?? LONGEST
		);
		p.stdout.on('data', (b: Buffer) => {
			if ((size += b.length) > (o.most ?? MOST))
				stop(new GitError('The repository is too large.', 'large'));
			else out.push(b);
		});
		p.stderr.on('data', (b: Buffer) => (err = (err + b.toString()).slice(-8000)));
		p.stdin.on('error', () => {}); // it has ended before it read everything
		p.on('error', (e) => {
			clearTimeout(timer);
			running.delete(p);
			fail(e);
		});
		p.on('close', (code, signal) => {
			clearTimeout(timer);
			running.delete(p);
			if (why) return fail(why);
			if (signal === 'SIGXFSZ' || code === 153)
				return fail(new GitError('The repository is too large.', 'large'));
			done({ code: code ?? 255, out: Buffer.concat(out), err });
		});
		p.stdin.end(o.input);
	});
}

/** Throws a `GitError` with a sentence for the user if it fails. */
export async function git(args: string[], o: Options = {}): Promise<Ran> {
	const r = await start('git', [...SETTINGS, ...args], o);
	if (r.code && !o.fine?.(r.code)) {
		const e = said(args.includes('--porcelain') ? `${r.err}\n${r.out}` : r.err);
		if (e.fault === 'other') console.error(`git ${args[0]}: ${r.err.trim()}`);
		throw e;
	}
	return r;
}
export const tool = (command: 'ssh-keygen' | 'ssh-keyscan', args: string[], timeout?: number) =>
	start(command, args, { timeout });

function refused(err: string) {
	const line = [...err.matchAll(/^remote: (?:(?:error|fatal): )?(.*\S)/gim)][0]?.[1];
	const reason = line ?? /\[remote rejected\].*\((.+)\)/.exec(err)?.[1] ?? '';
	return new GitError(
		`The server has refused it${reason ? `: “${reason.replace(/\p{Cc}/gu, '').slice(0, 200)}”` : '.'}`
	);
}
/** What `git` and `ssh` complain about, as a sentence. */
export function said(err: string): GitError {
	// what the server says itself comes first: its words could be any
	if (/\[remote rejected\]/i.test(err) && !/\((cannot lock|failed to update) ref/i.test(err))
		return refused(err);
	if (
		/marked as read.?only|deploy key does not have write|not allowed to push|write access/i.test(
			err
		)
	)
		return new GitError('The key may only read there. It needs write access.', 'readonly');
	if (
		/Host key verification failed|HOST IDENTIFICATION HAS CHANGED|No .* host key is known/i.test(
			err
		)
	)
		return new GitError(
			'The server shows another key than before. Somebody could be pretending to be it: nothing was sent.',
			'host'
		);
	if (
		/Permission denied|Repository not found|could not be found|does not appear to be a git repo|not found|DENIED/i.test(
			err
		)
	)
		return new GitError(
			'The server doesn’t let this key in. Is it added there, and is the address right?',
			'key'
		);
	if (/\[rejected\]|non-fast-forward|fetch first|(cannot lock|failed to update) ref/i.test(err))
		return new GitError('The repository has something newer. Pull first.', 'behind');
	if (/^remote: /im.test(err)) return refused(err);
	if (
		/timed out|refused|unreachable|closed by|reset by|No route|Broken pipe|hung up|early EOF/i.test(
			err
		)
	)
		return new GitError('The server doesn’t answer.', 'away');
	return new GitError('Git couldn’t do that.');
}

// ---- one after the other ----

const last = new Map<string, Promise<unknown>>();

/** Only one action at a time for each repository. */
export function alone<T>(repo: string, act: () => Promise<T>): Promise<T> {
	const mine = (last.get(repo) ?? Promise.resolve()).then(act, act);
	last.set(repo, mine);
	const over = () => last.get(repo) === mine && last.delete(repo);
	mine.then(over, over);
	return mine;
}
