import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { GitAnswer, GitDot, GitJob, GitPull, GitRepo } from '../src/lib/git.ts';
import { gitServer } from './git-server.ts';
import { start, type Server } from './server.ts';

// (on a busy computer; at the limit Bun would also end the `sshd` of the other tests)
setDefaultTimeout(60_000);
let s: Server;
let git: Awaited<ReturnType<typeof gitServer>>;
beforeAll(async () => {
	git = await gitServer();
	s = await start({ GIT_HOSTS: git.host });
}, 90_000);
afterAll(async () => {
	await s.stop();
	await git.down();
});
function sql(q: string, ...args: (string | null)[]) {
	const d = new Database(join(s.dir, 'wolframe.db'));
	d.run('PRAGMA busy_timeout = 2000');
	d.run(q, args);
	d.close();
}
const send = (body: unknown = {}, method = 'POST'): RequestInit => ({
	method,
	body: JSON.stringify(body),
	headers: { 'content-type': 'application/json' }
});
const make = async (user: string, title = 'T', team?: string) =>
	((await (await s.as(user)('/api/doc', send({ title, team }))).json()) as { id: string }).id;
const get = async <T>(user: string, path: string) => (await (await s.as(user)(path)).json()) as T;
const code = async (user: string, path: string, init?: RequestInit) =>
	(await s.as(user)(path, init)).status;
const job = async <T = null>(user: string, path: string, body?: unknown) => {
	const r = await s.as(user)(path, send(body));
	expect(r.status).toBe(200);
	const j = (await r.json()) as GitJob<T>;
	expect(j.done).toBe(true);
	return j;
};
async function joined(user: string, base: string, q = '') {
	const there = git.repo();
	const r = (await (await s.as(user)(`${base}${q}`, send({ url: there.url }))).json()) as GitRepo;
	git.letIn(r.key);
	const t = await job(user, `${base}/test${q}`, { fingerprint: r.fingerprint });
	expect(t.failed).toBeUndefined();
	return { there, ...r };
}

describe('who may do what with a document’s repository', () => {
	test('owners connect, writers commit, readers and others learn nothing', async () => {
		const doc = await make('own');
		const at = `/api/doc/${doc}/git`;
		for (const role of ['write', 'read'])
			sql('INSERT INTO members (doc, user, role) VALUES (?, ?, ?)', doc, `m-${role}`, role);
		expect(await code('m-write', at, send({ url: git.repo().url }))).toBe(403);
		expect(await get<GitAnswer>('m-write', at)).toEqual({
			state: null,
			pending: null,
			owner: false
		});
		// not tested yet: only its owner knows of it
		const r = (await (await s.as('own')(at, send({ url: git.repo().url }))).json()) as GitRepo;
		expect(r).toMatchObject({ ready: false, shared: false });
		expect((await get<GitAnswer>('own', at)).pending).toEqual(r);
		expect((await get<GitAnswer>('m-write', at)).pending).toBeNull();
		await joined('own', at);

		expect((await job('m-write', `${at}/commit`, { message: 'mine' })).failed).toBeUndefined();
		expect((await job('m-write', `${at}/push`)).failed).toBeUndefined();
		const { state, owner } = await get<GitAnswer>('m-write', at);
		expect(owner).toBe(false);
		expect(state!.log.map((c) => [c.message, c.who])).toEqual([['mine', 'm-write']]);
		for (const [user, status] of [
			['m-read', 403],
			['nobody', 404]
		] as const) {
			for (const p of ['', '?dot', '/job?id=x', '/file?blob=x'])
				expect(await code(user, at + p), `${user} ${p}`).toBe(status);
			for (const p of ['', '/test', '/look', '/commit', '/push', '/pull'])
				expect(await code(user, at + p, send()), `${user} ${p}`).toBe(status);
			expect(await code(user, at, send({}, 'DELETE'))).toBe(status);
		}
		expect(await code('m-write', at, send({}, 'DELETE'))).toBe(403);
		expect(await code('m-write', `${at}/test`, send())).toBe(403);
		expect(await code('own', `${at}/other`, send())).toBe(404);
		expect(await code('own', at, send({}, 'DELETE'))).toBe(200);
		expect(await get<GitDot>('own', `${at}?dot`)).toEqual({
			connected: false,
			waits: false,
			owner: true
		});
	});
	test('the answers and the database hold no private key, and no path of the server', async () => {
		const doc = await make('own2');
		const at = `/api/doc/${doc}/git`;
		await joined('own2', at);
		const text = await (await s.as('own2')(at)).text();
		expect(text).not.toContain('PRIVATE');
		expect(text).not.toContain(s.dir);
		expect(await code('own2', '/git/', {})).toBe(404);
	});
	test('a private address is refused', async () => {
		const at = `/api/doc/${await make('own3')}/git`;
		for (const url of [
			'git@localhost:x.git',
			'git@127.0.0.1:x.git',
			'ssh://git@169.254.169.254/x'
		]) {
			const r = await s.as('own3')(at, send({ url }));
			expect(r.status).toBe(409);
			expect(((await r.json()) as { message: string }).message).toContain('public internet');
		}
		expect(existsSync(join(s.dir, 'git'))).toBe(true);
	});
	test('not without end', async () => {
		const at = `/api/doc/${await make('own4')}/git`;
		const all = [];
		for (let i = 0; i < 11; i++) all.push(await code('own4', at, send({ url: 'nonsense' })));
		expect(all).toEqual([...Array(10).fill(409), 429]);
	});
	test('a role that is taken away while something waits counts at once', async () => {
		const doc = await make('late');
		const at = `/api/doc/${doc}/git`;
		const { there } = await joined('late', at);
		sql("INSERT INTO members (doc, user, role) VALUES (?, 'late-guest', 'write')", doc);
		git.slow(2);
		const looks = [1, 2].map(() => job('late', `${at}/look`));
		await Bun.sleep(200);
		const theirs = [
			job('late-guest', `${at}/commit`, { message: 'too late' }),
			job('late-guest', `${at}/push`)
		];
		await Bun.sleep(200);
		sql('DELETE FROM members WHERE doc = ?', doc);
		for (const j of await Promise.all(theirs)) expect(j.failed).toBeDefined();
		git.slow(0);
		await Promise.all(looks);
		expect(there.git('ls-remote', 'origin')).toBe('');
		expect((await get<GitAnswer>('late', at)).state).toMatchObject({ ahead: 0 });
	});
	test('disconnecting doesn’t wait for a server that is slow', async () => {
		const doc = await make('slow');
		const at = `/api/doc/${doc}/git`;
		await joined('slow', at);
		git.slow(15);
		const look = job('slow', `${at}/look`);
		await Bun.sleep(300);
		const begun = Date.now();
		expect(await code('slow', at, send({}, 'DELETE'))).toBe(200);
		expect(Date.now() - begun).toBeLessThan(3000);
		git.slow(0);
		expect((await look).failed?.message).toContain('any more');
		expect(await get<GitAnswer>('slow', at)).toMatchObject({ state: null, pending: null });
	});
	test('something that takes long goes on without the browser', async () => {
		const at = `/api/doc/${await make('own5')}/git`;
		const { there } = await joined('own5', at);
		await job('own5', `${at}/commit`, { message: 'x' });
		git.slow(1);
		const stop = new AbortController();
		const sent = s
			.as('own5')(`${at}/push`, { ...send(), signal: stop.signal })
			.catch(() => null);
		await Bun.sleep(300);
		stop.abort();
		await sent;
		expect((await get<GitAnswer>('own5', at)).state!.busy).toBe('push');
		git.slow(0);
		for (let i = 0; i < 60 && (await get<GitAnswer>('own5', at)).state!.busy; i++)
			await Bun.sleep(100);
		expect(there.log()).toHaveLength(1);
	});
});

describe('who may use the one with all documents', () => {
	test('only its owner: not the guests of a document in it', async () => {
		const doc = await make('all', 'Shared');
		sql("INSERT INTO members (doc, user, role) VALUES (?, 'guest', 'write')", doc);
		const { there } = await joined('all', '/api/git');
		const at = `/api/doc/${doc}/git`;
		expect((await get<GitAnswer>('all', at)).state!.repo).toMatchObject({ shared: true });
		expect(await get<GitDot>('all', `${at}?dot`)).toEqual({
			connected: true,
			waits: true,
			owner: true
		});
		expect(await get<GitAnswer>('guest', at)).toEqual({ state: null, pending: null, owner: false });
		for (const p of ['/look', '/commit', '/push', '/pull'])
			expect(await code('guest', at + p, send({ message: 'x' }))).toBe(404);
		expect((await get<GitAnswer>('guest', '/api/git')).state).toBeNull(); // (their own: none)
		const other = await make('all', 'Other');
		expect((await job('all', `${at}/commit`, { message: 'only this' })).failed).toBeUndefined();
		await job('all', '/api/git/push');
		expect(Object.keys(there.files())).toEqual(['Shared/main.typ']);
		// pulling in one document changes the others too, and says so
		await job('all', '/api/git/commit', { message: 'all' });
		await job('all', '/api/git/push');
		there.commit('hers', { 'Other/main.typ': 'from Ana' });
		const p = (await job<GitPull>('all', `${at}/pull`)).result!;
		expect(p.changes).toMatchObject([{ doc: other, title: 'Other' }]);
		expect((await job<GitPull>('all', `${at}/pull`, { at: p.at, choices: {} })).result!.done).toBe(
			true
		);
	});
	test('a team’s: only its admins, and it goes with the team', async () => {
		const team = (
			(await (await s.as('ann')('/api/team', send({ name: 'Lab', ns: 'lab-x' }))).json()) as {
				id: string;
			}
		).id;
		sql("INSERT INTO team_members (team, user, role) VALUES (?, 'wim', 'write')", team);
		const { there } = await joined('ann', '/api/git', `?team=${team}`);
		const doc = await make('wim', 'Paper', team);
		for (const user of ['wim', 'nobody']) {
			expect(await code(user, `/api/git?team=${team}`)).toBe(404);
			expect(await code(user, `/api/git/commit?team=${team}`, send({ message: 'x' }))).toBe(404);
		}
		expect((await get<GitAnswer>('wim', `/api/doc/${doc}/git`)).state).toBeNull();
		await job('ann', `/api/git/commit?team=${team}`, { message: 'x' });
		await job('ann', `/api/git/push?team=${team}`);
		expect(Object.keys(there.files())).toEqual(['Paper/main.typ']);
		// a pull that somebody has begun doesn't end after they aren't admin any more
		there.commit('hers', { 'Paper/main.typ': 'x' });
		const p = (await job<GitPull>('ann', `/api/git/pull?team=${team}`)).result!;
		sql(
			"UPDATE team_members SET role = CASE user WHEN 'ann' THEN 'write' ELSE 'admin' END WHERE team = ?",
			team
		);
		expect(await code('ann', `/api/git/pull?team=${team}`, send({ at: p.at, choices: {} }))).toBe(
			404
		);
		sql('DELETE FROM documents WHERE id = ?', doc);
		expect(await code('wim', `/api/team/${team}`, send({}, 'DELETE'))).toBe(200);
		const d = new Database(join(s.dir, 'wolframe.db'), { readonly: true });
		expect(d.query('SELECT 1 FROM repos WHERE owner = ?').get(`team:${team}`)).toBeNull();
		d.close();
	});
	test('the name in commits is each user’s own', async () => {
		expect(await get('zoe', '/api/git/me')).toEqual({ name: 'zoe', email: 'zoe@wolframe.invalid' });
		expect(
			await code('zoe', '/api/git/me', send({ name: 'Zoë', email: 'z@example.org' }, 'PUT'))
		).toBe(200);
		expect(await get('zoe', '/api/git/me')).toEqual({ name: 'Zoë', email: 'z@example.org' });
		expect(await code('zoe', '/api/git/me', send({ name: '', email: 'x' }, 'PUT'))).toBe(409);
	});
});
