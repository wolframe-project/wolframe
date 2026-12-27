import './setup.ts';
import {
	existsSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import * as Y from 'yjs';
import type { Choice, GitPull } from '../src/lib/git.ts';
import { addBlob, addText, files, removeFile, rename, replaceFile } from '../src/lib/project.ts';
import type { User } from '../src/lib/server/access.ts';
import { db, putBlob } from '../src/lib/server/db.ts';
import {
	append,
	create,
	filesOf,
	fromFiles,
	listen,
	purge,
	setDeleted,
	setMeta,
	setOwner,
	state
} from '../src/lib/server/docs.ts';
import { versions } from '../src/lib/server/history.ts';
import {
	anything,
	commit,
	connect,
	disconnect,
	fingerprint,
	look,
	pull,
	push,
	setAuthor,
	status,
	test as tested,
	tidyRepos
} from '../src/lib/server/git/repo.ts';
import { dirOf, ownRepo, repoById, sharedRepo } from '../src/lib/server/git/store.ts';
import { git } from '../src/lib/server/git/run.ts';
import { gitServer } from './git-server.ts';

const bo: User = { name: 'bo', display: 'Bo' };
// (on a busy computer; at the limit Bun would also end the `sshd` of the other tests)
setDefaultTimeout(60_000);
let server: Awaited<ReturnType<typeof gitServer>>;
beforeAll(async () => void (server = await gitServer()));
afterAll(() => server.down());

/** Changes the document as a browser would. */
function edit(id: string, fn: (d: Y.Doc) => void, user = 'bo') {
	const d = new Y.Doc();
	Y.applyUpdate(d, state(id).update);
	const sv = Y.encodeStateVector(d);
	fn(d);
	append(id, user, Y.encodeStateAsUpdate(d, sv));
}
const file = (d: Y.Doc, path: string) => files(d).find((f) => f.path === path)!;
const write = (id: string, path: string, text: string) =>
	edit(id, (d) => {
		const f = file(d, path);
		if (!f) return void addText(d, path, text);
		f.text!.delete(0, f.text!.length);
		f.text!.insert(0, text);
	});
const texts = (id: string) =>
	Object.fromEntries(filesOf(id).map((f) => [f.path, f.text?.toString() ?? f.blob!.slice(0, 8)]));
const make = (all: Record<string, string>, title = 'Heat', owner = 'bo') =>
	create('bo', title, (d) => Object.entries(all).forEach(([p, t]) => addText(d, p, t)), owner);

type Remote = ReturnType<typeof server.repo>;
/** A document (or all of them) connected with a repository. */
async function joined(f: { doc: string } | { owner: string }, there: Remote = server.repo()) {
	const r = await connect('bo', f, there.url);
	server.letIn(r.public_key);
	const files = await tested(r.id, fingerprint(r.host_key!));
	return { id: r.id, there, ...files };
}
const go = (id: string, p: GitPull, choices: Record<string, Choice> = {}, may = () => true) =>
	pull(id, bo, { at: p.at, choices, may });
const pullNow = async (id: string) => {
	const p = await go(id, await pull(id, bo));
	expect(p.done).toBe(true);
	return p;
};
const kinds = (l: { path: string; kind: string }[]) => l.map((f) => `${f.kind} ${f.path}`);
const waiting = async (id: string, doc?: string) => kinds((await status(repoById(id)!, doc)).files);

describe('connecting', () => {
	test('the server’s key is compared once, ours has to be added, with the right to write', async () => {
		const doc = make({ 'main.typ': 'x' });
		const there = server.repo();
		const r = await connect('bo', { doc }, there.url);
		expect(r.host_ok).toBe(0);
		expect(r.public_key).toStartWith('ssh-ed25519 ');
		await expect(tested(r.id)).rejects.toMatchObject({ fault: 'host' });
		await expect(tested(r.id, 'SHA256:other')).rejects.toMatchObject({ fault: 'host' });
		await expect(tested(r.id, fingerprint(r.host_key!))).rejects.toMatchObject({ fault: 'key' });
		await expect(commit(r.id, bo, 'x')).rejects.toThrow('tested');
		// the same address again keeps the key that was perhaps added meanwhile
		expect((await connect('bo', { doc }, there.url)).public_key).toBe(r.public_key);
		server.letIn(r.public_key, 'read');
		await expect(tested(r.id)).rejects.toMatchObject({ fault: 'readonly' });
		server.letNobodyIn();
		server.letIn(r.public_key);
		expect(await tested(r.id)).toEqual({ files: 0 });
		expect(there.git('ls-remote', 'origin')).toBe(''); // nothing was written
		await expect(connect('bo', { doc }, there.url)).rejects.toThrow('already');
	});
	test('only the server can read the key', async () => {
		const { id } = await joined({ doc: make({ 'main.typ': 'x' }) });
		expect(statSync(join(dirOf(id), 'key')).mode & 0o777).toBe(0o600);
		expect(statSync(dirOf(id)).mode & 0o777).toBe(0o700);
		const all = db.query('SELECT * FROM repos').all();
		expect(JSON.stringify(all)).not.toContain('PRIVATE');
	});
	test('a server with another key than before gets nothing', async () => {
		const doc = make({ 'main.typ': 'x' });
		const { id, there } = await joined({ doc });
		await commit(id, bo, 'first');
		await server.down();
		server.newHostKey();
		await server.up();
		await expect(push(id)).rejects.toMatchObject({ fault: 'host' });
		expect(there.git('ls-remote', 'origin')).toBe('');
	});
	test('a server that says nothing is given up, with all that was started for it', async () => {
		const begun = Date.now();
		const { url } = server.repo();
		const mark = crypto.randomUUID();
		const slow = { env: { GIT_SSH_COMMAND: `sleep 30; : ${mark}` }, timeout: 500 };
		await expect(git(['ls-remote', url], slow)).rejects.toMatchObject({ fault: 'away' });
		expect(Date.now() - begun).toBeLessThan(5000);
		await Bun.sleep(300); // (they need a moment to die)
		const left = Bun.spawnSync(['ps', '-axo', 'pid,ppid,pgid,stat,command'])
			.stdout.toString()
			.split('\n')
			.filter((l) => l.includes(mark))
			.join('\n');
		expect(left).toBe('');
	});
	test('a small repository that unpacks to millions of files does no harm', async () => {
		const doc = make({ 'main.typ': 'x' });
		const there = server.repo();
		const run = (input: string, ...args: string[]) =>
			Bun.spawnSync(['git', ...args], { cwd: there.work, stdin: Buffer.from(input) })
				.stdout.toString()
				.trim();
		let kind = `100644 blob ${run('x', 'hash-object', '-w', '--stdin')}`;
		for (let i = 0; i < 7; i++) {
			const all = Array.from({ length: 10 }, (_, n) => `${kind}\tf${n}`).join('\n');
			kind = `040000 tree ${run(`${all}\n`, 'mktree')}`;
		}
		const c = there.git('commit-tree', '-m', 'bomb', kind.split(' ')[2]).trim();
		there.git('push', '-q', 'origin', `${c}:refs/heads/main`);
		const r = await connect('bo', { doc }, there.url);
		server.letIn(r.public_key);
		const before = process.memoryUsage.rss();
		const all = tested(r.id, fingerprint(r.host_key!));
		await expect(all).rejects.toMatchObject({ fault: 'large' });
		expect((process.memoryUsage.rss() - before) / 2 ** 20).toBeLessThan(200);
		expect(texts(doc)).toEqual({ 'main.typ': 'x' });
	});
	test('disconnecting takes the key and the copy away', async () => {
		const doc = make({ 'main.typ': 'x' });
		const { id } = await joined({ doc });
		await commit(id, bo, 'x');
		await disconnect(id);
		expect(existsSync(dirOf(id))).toBe(false);
		expect(ownRepo(doc)).toBeNull();
		expect(db.query('SELECT 1 FROM repo_points WHERE repo = ?').get(id)).toBeNull();
	});
	test('a server that is down says so, and one can still commit', async () => {
		const doc = make({ 'main.typ': 'x' });
		const { id, there } = await joined({ doc });
		await server.down();
		await commit(id, bo, 'first');
		await expect(push(id)).rejects.toMatchObject({ fault: 'away' });
		await server.up();
		await push(id);
		expect(there.files()).toEqual({ 'main.typ': 'x' });
	});
});

describe('committing and pushing', () => {
	test('files, folders, pictures; then only what has changed', async () => {
		const png = new Uint8Array([137, 80, 78, 71, 0, 1, 2, 255]);
		const doc = make({ 'main.typ': '= Hi\n', 'ch/ä b.typ': 'ü 😀' });
		edit(doc, (d) => addBlob(d, 'img/a.png', putBlob(doc, png)));
		const { id, there } = await joined({ doc });
		expect(await waiting(id, doc)).toEqual(['new ch/ä b.typ', 'new img/a.png', 'new main.typ']);
		await expect(commit(id, bo, '  ')).rejects.toThrow('few words');
		await commit(id, bo, 'First\n\nwith more');
		expect(await waiting(id, doc)).toEqual([]);
		expect(await anything(repoById(id)!, doc)).toBe(true); // not pushed yet
		await push(id);
		expect(await anything(repoById(id)!, doc)).toBe(false);
		expect(Object.keys(there.files())).toEqual(['ch/ä b.typ', 'img/a.png', 'main.typ']);
		expect(there.files()['ch/ä b.typ']).toBe('ü 😀');
		there.git('pull', '-q', 'origin', 'main');
		expect(new Uint8Array(readFileSync(join(there.work, 'img/a.png')))).toEqual(png);
		expect(there.git('fsck', '--strict')).toBe('');
		expect(there.log()).toEqual(['Bo <bo@wolframe.invalid> First']);
		await expect(commit(id, bo, 'again')).rejects.toThrow('nothing to commit');

		edit(doc, (d) => {
			rename(d, file(d, 'ch/ä b.typ').id, 'two.typ');
			file(d, 'main.typ').text!.insert(4, '!');
			removeFile(d, file(d, 'img/a.png').id);
		});
		expect(await waiting(id, doc)).toEqual([
			'deleted img/a.png',
			'changed main.typ',
			'renamed two.typ'
		]);
		setAuthor('bo', 'Bo <b> \n'.replace(/[<>]/g, ''), 'bo@example.org');
		await commit(id, bo, 'Second');
		await push(id);
		db.run('DELETE FROM git_people');
		expect(there.files()).toEqual({ 'main.typ': '= Hi!\n', 'two.typ': 'ü 😀' });
		expect(there.log()[0]).toBe('Bo b <bo@example.org> Second');
		const s = await status(repoById(id)!, doc);
		expect(s.log.map((c) => [c.message, c.pushed])).toEqual([
			['Second', true],
			['First', true]
		]);
		expect(s).toMatchObject({ ahead: 0, behind: 0 });
	});
	test('what is changed back isn’t changed', async () => {
		const doc = make({ 'main.typ': 'one' });
		const { id } = await joined({ doc });
		await commit(id, bo, 'x');
		write(doc, 'main.typ', 'two');
		expect(await waiting(id, doc)).toEqual(['changed main.typ']);
		write(doc, 'main.typ', 'one');
		expect(await waiting(id, doc)).toEqual([]);
	});
	test('names with a dot stay out: nobody can start a workflow that way', async () => {
		const doc = make({
			'main.typ': 'x',
			'.github/workflows/a.yml': 'run: evil',
			'a/.git/config': 'y'
		});
		const { id, there } = await joined({ doc });
		await commit(id, bo, 'x');
		await push(id);
		expect(Object.keys(there.files())).toEqual(['main.typ']);
		expect((await status(repoById(id)!, doc)).left).toHaveLength(2);
	});
	test('never over something newer', async () => {
		const doc = make({ 'main.typ': 'x\n' });
		const { id, there } = await joined({ doc });
		await commit(id, bo, 'x');
		await push(id);
		there.commit('Ana’s', { 'ana.typ': 'hello' });
		write(doc, 'main.typ', 'y\n');
		await commit(id, bo, 'y');
		await expect(push(id)).rejects.toMatchObject({ fault: 'behind' });
		expect(await status(repoById(id)!, doc)).toMatchObject({
			ahead: 1,
			behind: 1,
			behindBy: ['Ana Berg']
		});
		expect(there.log()[0]).toContain('Ana’s');
	});
	test('nobody’s name or message can add a line to a commit', async () => {
		const doc = make({ 'main.typ': 'x' });
		const { id, there } = await joined({ doc });
		await commit(id, { name: 'e vil', display: 'E\nparent 0<x>' }, 'a\0b');
		await push(id);
		expect(there.log()).toEqual(['E parent 0 x <evil@wolframe.invalid> ab']);
		expect(() => setAuthor('bo', 'a<b', 'a@b')).toThrow();
		expect(() => setAuthor('bo', 'a', 'a@b>\nx')).toThrow();
	});
});

describe('pulling', () => {
	/** A document and its repository, equal. */
	async function equal(all: Record<string, string>) {
		const doc = make(all);
		const j = await joined({ doc });
		await commit(j.id, bo, 'first');
		await push(j.id);
		return { doc, ...j };
	}
	const long = Array.from({ length: 20 }, (_, i) => `line ${i}\n`).join('');

	test('says what it will do, and does it only then', async () => {
		const { doc, id, there } = await equal({
			'main.typ': long,
			'old.typ': 'old text\nof some length\n',
			'gone.typ': 'g'
		});
		there.commit(
			'Ana’s work',
			{ 'main.typ': long.replace('line 3', 'LINE 3'), 'gone.typ': null, 'new.bib': '@a' },
			() => there.git('mv', 'old.typ', 'better.typ')
		);
		const ids = Object.fromEntries(filesOf(doc).map((f) => [f.path, f.id]));
		const p = await pull(id, bo);
		expect(p.commits.map((c) => [c.message, c.who])).toEqual([['Ana’s work', 'Ana Berg']]);
		expect(kinds(p.changes[0].files)).toEqual([
			...['renamed better.typ', 'deleted gone.typ', 'changed main.typ', 'new new.bib']
		]);
		expect(p.places).toEqual([]);
		expect(texts(doc)['main.typ']).toBe(long); // nothing yet

		const heard: number[] = [];
		const stop = listen(doc, (e) => heard.push(e.seq));
		expect((await go(id, p)).done).toBe(true);
		stop();
		expect(heard).toHaveLength(1); // one edit, and open browsers have it
		expect(texts(doc)).toEqual({
			'better.typ': 'old text\nof some length\n',
			'main.typ': long.replace('line 3', 'LINE 3'),
			'new.bib': '@a'
		});
		const now = Object.fromEntries(filesOf(doc).map((f) => [f.path, f.id]));
		expect([now['main.typ'], now['better.typ']]).toEqual([ids['main.typ'], ids['old.typ']]);
		expect(await waiting(id, doc)).toEqual([]);
		expect(versions(doc).map((v) => v.name)).toContain('Before pulling from Git');
		expect(await pull(id, bo)).toMatchObject({ commits: [], done: false });
		expect(there.log()).toHaveLength(2); // no merge commit without need
	});

	test('what isn’t committed yet is merged, and stays uncommitted', async () => {
		const { doc, id, there } = await equal({ 'main.typ': long });
		there.commit('top', { 'main.typ': long.replace('line 1\n', 'LINE 1\n') });
		write(doc, 'main.typ', long.replace('line 18', 'Line 18 of mine'));
		write(doc, 'mine.typ', 'mine');
		const p = await pullNow(id);
		expect(p.changes[0].files).toEqual([{ path: 'main.typ', kind: 'changed', together: true }]);
		const both = long.replace('line 1\n', 'LINE 1\n').replace('line 18', 'Line 18 of mine');
		expect(texts(doc)).toEqual({ 'main.typ': both, 'mine.typ': 'mine' });
		expect(await waiting(id, doc)).toEqual(['changed main.typ', 'new mine.typ']);
		expect((await status(repoById(id)!, doc)).ahead).toBe(0);
	});

	test('commits on both sides meet in a merge, without what isn’t committed', async () => {
		const { doc, id, there } = await equal({ 'main.typ': long });
		there.commit('top', { 'main.typ': long.replace('line 1\n', 'LINE 1\n') });
		write(doc, 'main.typ', long.replace('line 18', 'Line 18 of mine'));
		await commit(id, bo, 'bottom');
		write(doc, 'draft.typ', 'not ready');
		await pullNow(id);
		expect(await waiting(id, doc)).toEqual(['new draft.typ']);
		await push(id);
		expect(there.files()).toEqual({
			'main.typ': long.replace('line 1\n', 'LINE 1\n').replace('line 18', 'Line 18 of mine')
		});
		expect(there.log()).toHaveLength(4);
		expect(there.git('fetch', '-q', 'origin') + there.git('fsck', '--strict')).toBe('');
	});

	test('the same line on both sides: ours, theirs or both; nothing happens before', async () => {
		for (const [choice, line] of [
			['ours', 'my 5\n'],
			['theirs', 'her 5\n'],
			['both', 'my 5\nher 5\n']
		] as const) {
			const { doc, id, there } = await equal({ 'main.typ': long });
			there.commit('hers', { 'main.typ': long.replace('line 5\n', 'her 5\n') });
			write(doc, 'main.typ', long.replace('line 5\n', 'my 5\n'));
			const p = await pull(id, bo);
			expect(p.places).toHaveLength(1);
			expect(p.places[0]).toMatchObject({
				...{ kind: 'text', path: 'main.typ', line: 6, ours: 'my 5\n', theirs: 'her 5\n' },
				...{ before: 'line 2\nline 3\nline 4\n', after: 'line 6\nline 7\nline 8\n' },
				...{ who: 'Ana Berg', choice: null }
			});
			expect((await go(id, p)).done).toBe(false);
			expect(texts(doc)['main.typ']).toBe(long.replace('line 5\n', 'my 5\n'));
			expect((await go(id, p, { [p.places[0].key]: choice })).done).toBe(true);
			expect(texts(doc)['main.typ']).toBe(long.replace('line 5\n', line));
		}
	});

	test('somebody writes meanwhile: choices that still fit are kept, the others asked again', async () => {
		const { doc, id, there } = await equal({ 'main.typ': long });
		const hers = long.replace('line 5\n', 'her 5\n').replace('line 15\n', 'her 15\n');
		there.commit('hers', { 'main.typ': hers });
		write(doc, 'main.typ', long.replace('line 5\n', 'my 5\n').replace('line 15\n', 'my 15\n'));
		const p = await pull(id, bo);
		const choices = Object.fromEntries(p.places.map((x) => [x.key, 'theirs' as const]));
		write(
			doc,
			'main.typ',
			texts(doc)['main.typ'].replace('my 15', 'my own 15').replace('line 10', 'ten')
		);
		const again = await go(id, p, choices);
		expect(again.done).toBe(false);
		expect(again.places.map((x) => x.choice)).toEqual(['theirs', null]);
		const all = { ...choices, [again.places[1].key]: 'ours' as const };
		expect((await go(id, again, all)).done).toBe(true);
		expect(texts(doc)['main.typ']).toBe(
			hers.replace('her 15', 'my own 15').replace('line 10', 'ten')
		);
	});
	test('what is typed while it works isn’t lost', async () => {
		const { doc, id, there } = await equal({ 'main.typ': long });
		there.commit('hers', { 'main.typ': long.replace('line 1\n', 'LINE 1\n') });
		const p = await pull(id, bo);
		const doing = go(id, p, {}, () => {
			// (the very last moment)
			edit(doc, (d) => file(d, 'main.typ').text!.insert(long.length, 'typed'));
			return true;
		});
		expect((await doing).done).toBe(true);
		expect(texts(doc)['main.typ']).toBe(`${long.replace('line 1\n', 'LINE 1\n')}typed`);
	});
	test('whoever may not write any more changes nothing', async () => {
		const { doc, id, there } = await equal({ 'main.typ': 'a\n' });
		there.commit('hers', { 'main.typ': 'b\n' });
		const p = await pull(id, bo);
		await expect(go(id, p, {}, () => false)).rejects.toThrow('any more');
		expect(texts(doc)['main.typ']).toBe('a\n');
		expect((await status(repoById(id)!, doc)).behind).toBe(1);
	});
	test('only what was shown is taken', async () => {
		const { id, there } = await equal({ 'main.typ': 'a\n' });
		there.commit('1', { 'main.typ': 'b\n' });
		const p = await pull(id, bo);
		there.commit('2', { 'main.typ': 'c\n' });
		await look(id);
		await expect(go(id, p)).rejects.toThrow('pull again');
	});

	test('deleted on one side, changed on the other', async () => {
		for (const [choice, mine, hers] of [
			['ours', 'my change\n', undefined],
			['theirs', undefined, 'her change\n']
		] as const) {
			const { doc, id, there } = await equal({ 'a.typ': 'a\n', 'b.typ': 'b\n', 'main.typ': '' });
			there.commit('hers', { 'a.typ': null, 'b.typ': 'her change\n' });
			write(doc, 'a.typ', 'my change\n');
			edit(doc, (d) => removeFile(d, file(d, 'b.typ').id));
			const p = await pull(id, bo);
			expect(p.places.map((x) => x.kind === 'deleted' && [x.path, x.by, x.text, x.was])).toEqual([
				['a.typ', 'theirs', 'my change\n', 'a\n'],
				['b.typ', 'ours', 'her change\n', 'b\n']
			]);
			await go(id, p, Object.fromEntries(p.places.map((x) => [x.key, choice])));
			expect(texts(doc)['a.typ']).toBe(mine as string);
			expect(texts(doc)['b.typ']).toBe(hers as string);
		}
	});
	test('two pictures: one of them, or both', async () => {
		for (const choice of ['ours', 'theirs', 'both'] as const) {
			const doc = make({ 'main.typ': '' });
			const pic = (n: number) => new Uint8Array([137, 80, 78, 71, n]);
			edit(doc, (d) => addBlob(d, 'a.png', putBlob(doc, pic(1))));
			const { id, there } = await joined({ doc });
			await commit(id, bo, 'x');
			await push(id);
			there.commit('hers', { 'a.png': pic(2) });
			edit(doc, (d) => {
				removeFile(d, file(d, 'a.png').id);
				addBlob(d, 'a.png', putBlob(doc, pic(3)));
			});
			const p = await pull(id, bo);
			expect(p.places).toMatchObject([{ kind: 'file', path: 'a.png', oursSize: 5, theirsSize: 5 }]);
			await go(id, p, { [p.places[0].key]: choice });
			await commit(id, bo, 'now').catch(() => {});
			await push(id);
			there.git('pull', '-q', 'origin', 'main');
			const at = (f: string) => readFileSync(join(there.work, f)).at(-1);
			expect(at('a.png')).toBe(choice === 'theirs' ? 2 : 3);
			expect(existsSync(join(there.work, 'a (2).png'))).toBe(choice === 'both');
			if (choice === 'both') expect(at('a (2).png')).toBe(2);
		}
	});
	test('renamed here, changed there, and the other way round', async () => {
		const { doc, id, there } = await equal({
			'a.typ': long,
			'b.typ': long.replaceAll('line', 'b')
		});
		there.commit('hers', { 'a.typ': long.replace('line 2\n', 'her 2\n') }, () =>
			there.git('mv', 'b.typ', 'dir/b.typ'.replace('dir/', 'new-'))
		);
		edit(doc, (d) => {
			rename(d, file(d, 'a.typ').id, 'first.typ');
			file(d, 'b.typ').text!.insert(0, 'mine\n');
		});
		await pullNow(id);
		expect(texts(doc)).toEqual({
			'first.typ': long.replace('line 2\n', 'her 2\n'),
			'new-b.typ': `mine\n${long.replaceAll('line', 'b')}`
		});
		await commit(id, bo, 'x');
		await push(id);
		expect(there.files()).toEqual(texts(doc));
	});

	test('a repository that has files already: both come together', async () => {
		const there = server.repo();
		there.commit('hers', { 'main.typ': 'from git\n', 'same.typ': 'same\n', 'lib/x.typ': 'x' });
		const doc = make({ 'main.typ': '', 'same.typ': 'same\n', 'mine.typ': 'mine' });
		const { id, files } = await joined({ doc }, there);
		expect(files).toBe(3);
		await pullNow(id); // (an empty main.typ is nothing to choose)
		expect(texts(doc)).toEqual({
			...{ 'main.typ': 'from git\n', 'same.typ': 'same\n', 'lib/x.typ': 'x', 'mine.typ': 'mine' }
		});
		expect(await waiting(id, doc)).toEqual(['new mine.typ']);
		await commit(id, bo, 'mine');
		await push(id);
		expect(there.files()).toEqual(texts(doc));
	});
	test('… also after a first commit that knows nothing of it', async () => {
		const there = server.repo();
		there.commit('hers', { 'a.typ': 'a\n', 'main.typ': 'hers\n' });
		const doc = make({ 'main.typ': 'mine\n' });
		const { id } = await joined({ doc }, there);
		await commit(id, bo, 'mine');
		await expect(push(id)).rejects.toMatchObject({ fault: 'behind' });
		const p = await pull(id, bo);
		expect(p.places).toHaveLength(1);
		await go(id, p, { [p.places[0].key]: 'both' });
		await push(id);
		expect(there.files()).toEqual({ 'a.typ': 'a\n', 'main.typ': 'mine\nhers\n' });
	});

	test('line ends, a BOM and modes stay as they are there', async () => {
		const there = server.repo();
		const win = '\uFEFFone\r\ntwo\r\nthree\r\n';
		there.commit(
			'hers',
			{ 'win.typ': win, 'run.txt': 'x' },
			(d) => void Bun.spawnSync(['chmod', '+x', join(d, 'run.txt')])
		);
		const doc = make({ 'main.typ': 'm' });
		const { id } = await joined({ doc }, there);
		await pullNow(id);
		expect(texts(doc)['win.typ']).toBe('one\ntwo\nthree\n');
		expect(await waiting(id, doc)).toEqual(['new main.typ']);
		write(doc, 'win.typ', 'one\n2\nthree\n');
		write(doc, 'run.txt', 'y');
		expect(await waiting(id, doc)).toEqual(['new main.typ', 'changed run.txt', 'changed win.typ']);
		await commit(id, bo, 'mine');
		await push(id);
		expect(there.files()['win.typ']).toBe('\uFEFFone\r\n2\r\nthree\r\n');
		expect(
			there.git('ls-tree', 'origin/main', 'run.txt') ||
				there.git('fetch') + there.git('ls-tree', 'origin/main', 'run.txt')
		).toContain('100755');
		// and merging doesn't take them for changes
		there.commit('hers', { 'win.typ': '\uFEFFone\r\n2\r\nthree\r\nfour\r\n' });
		write(doc, 'win.typ', '1\n2\nthree\n');
		await pullNow(id);
		expect(texts(doc)['win.typ']).toBe('1\n2\nthree\nfour\n');
	});
	test('no line end at the end is added, whatever is chosen', async () => {
		for (const [choice, end] of [
			['ours', 'my end'],
			['theirs', 'her end'],
			['both', 'my end\nher end']
		] as const) {
			const { doc, id, there } = await equal({ 'main.typ': 'a\nend' });
			there.commit('hers', { 'main.typ': 'a\nher end' });
			write(doc, 'main.typ', 'a\nmy end');
			const p = await pull(id, bo);
			await go(id, p, { [p.places[0].key]: choice });
			expect(texts(doc)['main.typ']).toBe(`a\n${end}`);
		}
	});
	test('texts that look like marks of a conflict', async () => {
		const marks = '<<<<<<< ours\n=======\n>>>>>>> theirs\n=========== x\n';
		const { doc, id, there } = await equal({ 'main.typ': `${marks}${long}` });
		there.commit('hers', { 'main.typ': `${marks}${long.replace('line 5\n', 'her 5\n')}` });
		write(doc, 'main.typ', `${marks}${long.replace('line 5\n', '=======\n')}`);
		const p = await pull(id, bo);
		expect(p.places).toMatchObject([{ ours: '=======\n', theirs: 'her 5\n' }]);
		await go(id, p, { [p.places[0].key]: 'theirs' });
		expect(texts(doc)['main.typ']).toBe(`${marks}${long.replace('line 5\n', 'her 5\n')}`);
	});

	test('what a document can’t hold stays in the repository, untouched', async () => {
		const there = server.repo();
		const sub = server.repo();
		sub.commit('s', { x: 'x' });
		there.commit(
			'hers',
			{
				'main.typ': 'm',
				'.gitignore': 'x\n',
				'back\\slash.typ': 'b',
				[`${'l'.repeat(210)}.typ`]: 'l'
			},
			(d) => {
				symlinkSync('/etc/passwd', join(d, 'link.typ'));
				there.git('clone', '-q', sub.at, 'module');
			}
		);
		const before = there.git('ls-tree', '-r', 'HEAD');
		const doc = make({ 'main.typ': 'm' });
		const { id } = await joined({ doc }, there);
		const p = await pullNow(id);
		expect(p.left).toHaveLength(5);
		expect(texts(doc)).toEqual({ 'main.typ': 'm' });
		write(doc, 'main.typ', 'n');
		write(doc, 'a.typ', 'a');
		await commit(id, bo, 'mine');
		await push(id);
		there.git('fetch', '-q');
		const after = there.git('ls-tree', '-r', 'origin/main');
		const rest = (s: string) => s.split('\n').filter((l) => !/\t(main|a)\.typ$/.test(l));
		expect(rest(after)).toEqual(rest(before));
		expect(there.files()['main.typ']).toBe('n');
		// a file of ours that has the name of a link takes its place
		write(doc, 'link.typ', 'mine');
		await commit(id, bo, 'link');
		await push(id);
		expect(there.files()['link.typ']).toBe('mine');
	});
	test('if everything was deleted there, the document stays', async () => {
		const { doc, id, there } = await equal({ 'main.typ': 'm' });
		there.commit(
			'oops',
			{ 'main.typ': null, README: 'r' },
			(d) => void Bun.spawnSync(['rm', join(d, 'README')])
		);
		await pullNow(id);
		expect(texts(doc)).toEqual({ 'main.typ': 'm' });
		expect(await waiting(id, doc)).toEqual(['new main.typ']);
	}, 20_000);
	test('the copy on the server is lost: it starts over, and nothing else is', async () => {
		const { doc, id, there } = await equal({ 'main.typ': 'one\n' });
		Bun.spawnSync(['rm', '-rf', join(dirOf(id), 'repo.git')]);
		write(doc, 'main.typ', 'two\n');
		const p = await pull(id, bo);
		expect(p.places).toHaveLength(1);
		await go(id, p, { [p.places[0].key]: 'ours' });
		await commit(id, bo, 'two');
		await push(id);
		expect(there.files()).toEqual({ 'main.typ': 'two\n' });
	});
	test('locks of a server that was stopped don’t block it for ever', async () => {
		const { doc, id } = await equal({ 'main.typ': 'one\n' });
		await tidyRepos();
		write(doc, 'main.typ', 'two\n');
		await commit(id, bo, 'two');
		await push(id);
		expect(readdirSync(dirOf(id)).sort()).toEqual([
			'key',
			'key.pub',
			'known_hosts',
			'repo.git',
			'ssh_config'
		]);
	});
});

describe('one repository for all documents', () => {
	const own = async (owner: string, titles: Record<string, string>) => {
		const ids = Object.entries(titles).map(([t, text]) => make({ 'main.typ': text }, t, owner));
		return { ids, ...(await joined({ owner })) };
	};
	const pending = async (id: string) =>
		(await status(repoById(id)!)).docs.map((d) => `${d.kind} ${d.title}`);

	test('a folder for each, one or all at once', async () => {
		const { ids, id, there } = await own('u1', { Heat: 'h', 'Lab: 7/8': 'l', Heat2: 'x' });
		expect(await pending(id)).toEqual(['new Heat', 'new Heat2', 'new Lab: 7/8']);
		await commit(id, bo, 'Heat only', [ids[0]]);
		await push(id);
		expect(there.files()).toEqual({ 'Heat/main.typ': 'h' });
		await commit(id, bo, 'All');
		await push(id);
		expect(Object.keys(there.files())).toEqual([
			'Heat/main.typ',
			'Heat2/main.typ',
			'Lab- 7-8/main.typ'
		]);
		expect(await pending(id)).toEqual([]);

		// the same title twice, a new title, one deleted for good, one that moved away
		const twin = make({ 'main.typ': 't' }, 'heat', 'u1');
		setMeta(ids[1], { title: 'Results' });
		setOwner(ids[2], 'u-other');
		expect(await pending(id)).toEqual(['new heat', 'title Results', 'gone Heat2']);
		expect(await anything(repoById(id)!, ids[1])).toBe(true);
		await commit(id, bo, 'More');
		await push(id);
		expect(Object.keys(there.files())).toEqual([
			'Heat/main.typ',
			'Results/main.typ',
			'heat (2)/main.typ'
		]);
		expect(await pending(id)).toEqual([]);
		expect((await status(repoById(id)!, twin)).repo.folder).toBe('heat (2)');
	});
	test('a pull changes every document that was changed there, and only those', async () => {
		const { ids, id, there } = await own('u2', { A: 'a\n', B: 'b\n', C: 'c\n' });
		await commit(id, bo, 'x');
		await push(id);
		write(ids[2], 'main.typ', 'c, not committed\n');
		there.commit('hers', {
			...{ 'A/main.typ': 'A\n', 'B/new.typ': 'n', 'README.md': 'r', 'Not ours/main.typ': 'z' }
		});
		const p = await pullNow(id);
		expect(p.changes.map((c) => [c.title, ...kinds(c.files)])).toEqual([
			['A', 'changed main.typ'],
			['B', 'new new.typ']
		]);
		expect(texts(ids[0])).toEqual({ 'main.typ': 'A\n' });
		expect(texts(ids[2])).toEqual({ 'main.typ': 'c, not committed\n' });
		expect(await pending(id)).toEqual(['changed C']);
		await commit(id, bo, 'C');
		await push(id);
		expect(there.files()['README.md']).toBe('r');
		expect(there.files()['Not ours/main.typ']).toBe('z');
	});
	test('a new title here while there is work there', async () => {
		const { ids, id, there } = await own('u3', { A: 'a\nb\nc\nd\n', B: 'b\n' });
		await commit(id, bo, 'x');
		await push(id);
		there.commit('hers', { 'A/main.typ': 'a\nb\nc\nD\n' });
		setMeta(ids[0], { title: 'Better' });
		write(ids[0], 'main.typ', 'A\nb\nc\nd\n');
		await commit(id, bo, 'title');
		write(ids[1], 'main.typ', 'draft of B\n');
		await pullNow(id);
		await push(id);
		expect(there.files()).toEqual({ 'Better/main.typ': 'A\nb\nc\nD\n', 'B/main.typ': 'b\n' });
		expect(await pending(id)).toEqual(['changed B']);
	});
	test('a folder deleted there doesn’t delete the document', async () => {
		const { ids, id, there } = await own('u4', { A: 'a', B: 'b' });
		await commit(id, bo, 'x');
		await push(id);
		there.commit('hers', { A: null });
		await pullNow(id);
		expect(texts(ids[0])).toEqual({ 'main.typ': 'a' });
		expect(await pending(id)).toEqual(['new A']);
	});
	test('… also with a commit of ours in between', async () => {
		const { ids, id, there } = await own('u4b', { A: 'a', B: 'b' });
		await commit(id, bo, 'x');
		await push(id);
		there.commit('hers', { A: null });
		write(ids[1], 'main.typ', 'b2');
		await commit(id, bo, 'b2');
		await pullNow(id);
		await push(id);
		expect(texts(ids[0])).toEqual({ 'main.typ': 'a' });
		expect(there.files()['B/main.typ']).toBe('b2');
		expect(await status(repoById(id)!)).toMatchObject({ ahead: 0, behind: 0 });
	});
	test('connected again: folders are found by their titles', async () => {
		const { ids, id, there } = await own('u5', { A: 'a\n', B: 'b\n' });
		await commit(id, bo, 'x');
		await push(id);
		await disconnect(id);
		write(ids[0], 'main.typ', 'a2\n');
		const again = await joined({ owner: 'u5' }, there);
		const p = await pull(again.id, bo);
		expect(p.places).toHaveLength(1);
		await go(again.id, p, { [p.places[0].key]: 'ours' });
		expect(await pending(again.id)).toEqual(['changed A']);
		await commit(again.id, bo, 'y');
		await push(again.id);
		expect(there.files()).toEqual({ 'A/main.typ': 'a2\n', 'B/main.typ': 'b\n' });
	});
	test('one with a repository of its own is not in it; the trash is left alone', async () => {
		const { ids, id, there } = await own('u6', { A: 'a', B: 'b', C: 'c' });
		await commit(id, bo, 'x');
		await push(id);
		await joined({ doc: ids[0] });
		setDeleted(ids[1], new Date().toISOString());
		expect(await pending(id)).toEqual(['gone A']);
		await commit(id, bo, 'y');
		await push(id);
		expect(Object.keys(there.files())).toEqual(['B/main.typ', 'C/main.typ']);
		// deleted for good: its folder goes with the next commit
		setDeleted(ids[1], '2020-01-01T00:00:00.000Z');
		purge();
		expect(await pending(id)).toEqual(['gone B']);
		await commit(id, bo, 'z');
		await push(id);
		expect(Object.keys(there.files())).toEqual(['C/main.typ']);
	});
	test('deleting a document for good takes its own repository’s key along', async () => {
		const doc = make({ 'main.typ': 'x' });
		const { id } = await joined({ doc });
		setDeleted(doc, '2020-01-01T00:00:00.000Z');
		purge();
		expect(existsSync(dirOf(id))).toBe(false);
		expect(repoById(id)).toBeNull();
		expect(sharedRepo('bo')).toBeNull();
	});
	test('at night: what an older version has left goes, what is used stays', async () => {
		const [gone, stays] = [make({ 'main.typ': 'x' }), make({ 'main.typ': 'y' })];
		const [a, b] = [await joined({ doc: gone }), await joined({ doc: stays })];
		await commit(b.id, bo, 'x');
		db.run('DELETE FROM documents WHERE id = ?', [gone]);
		await tidyRepos();
		expect(repoById(a.id)).toBeNull();
		expect(existsSync(dirOf(a.id))).toBe(false);
		await push(b.id);
		expect(b.there.log()).toHaveLength(1);
	});
	test('titles that would be dangerous as a folder', async () => {
		const { id, there } = await own('u7', {
			'.git': '1',
			'../..': '2',
			'.github': '3',
			' ': '4',
			'a\nb': '5'
		});
		await commit(id, bo, 'x');
		await push(id);
		expect(Object.values(there.files()).sort()).toEqual(['1', '2', '3', '4', '5']);
		expect(Object.keys(there.files()).some((f) => /(^|\/)\./.test(f))).toBe(false);
	});
});

describe('nothing is lost, and nothing ends up in the wrong place', () => {
	const long = Array.from({ length: 20 }, (_, i) => `line ${i}\n`).join('');
	async function equal(all: Record<string, string>, owner?: string, title = 'Heat') {
		const doc = make(all, title, owner);
		const j = await joined(owner ? { owner } : { doc });
		await commit(j.id, bo, 'first');
		await push(j.id);
		return { doc, ...j };
	}
	const choose = (p: GitPull, c: Choice) => Object.fromEntries(p.places.map((x) => [x.key, c]));

	test('the server stops after a push, before it knows that it is done', async () => {
		const { doc, id, there } = await equal({ 'main.typ': 'a\nb\nc\n' }, 'n1');
		write(doc, 'main.typ', 'a\nb\nc\nd\n');
		setMeta(doc, { title: 'Warm' });
		await commit(id, bo, 'second');
		const { remote } = repoById(id)!;
		const points = db.query('SELECT * FROM repo_points WHERE repo = ?').all(id);
		await push(id);
		db.run('UPDATE repos SET remote = ? WHERE id = ?', [remote, id]);
		db.run('DELETE FROM repo_points WHERE repo = ?', [id]);
		for (const p of points as Record<string, string>[])
			db.run('INSERT INTO repo_points (repo, id, n, places) VALUES (?, ?, ?, ?)', [
				...[p.repo, p.id, p.n, p.places]
			]);
		write(doc, 'main.typ', 'a\nb\nc\nd\ne\n');
		await commit(id, bo, 'third, not pushed');
		there.commit('hers', { 'Warm/main.typ': 'ANA\nb\nc\nd\n' });
		await pullNow(id);
		expect(texts(doc)).toEqual({ 'main.typ': 'ANA\nb\nc\nd\ne\n' });
		await push(id);
		expect(there.files()).toEqual({ 'Warm/main.typ': 'ANA\nb\nc\nd\ne\n' });
	});

	test('files with the same contents aren’t taken for each other', async () => {
		for (const how of ['title', 'folder here', 'folder there']) {
			const { doc, id, there } = await equal(
				{ 'one/notes.typ': long, 'two/notes.typ': long },
				`n2${how}`
			);
			const [to, top] = [how === 'folder here' ? 'k/' : '', how === 'title' ? 'Warm' : 'Heat'];
			const hers = long.replace('line 3\n', 'ANA in two\n');
			if (how === 'folder there')
				there.commit('hers', { 'Heat/k/two/notes.typ': hers, 'Heat/two/notes.typ': null }, () =>
					there.git('mv', 'Heat/one', 'Heat/k/one')
				);
			else there.commit('hers', { 'Heat/two/notes.typ': hers });
			if (how === 'title') setMeta(doc, { title: 'Warm' });
			if (how === 'folder here')
				edit(doc, (d) => {
					for (const f of ['one', 'two'])
						rename(d, file(d, `${f}/notes.typ`).id, `k/${f}/notes.typ`);
				});
			const mine = long.replace('line 15\n', 'BO in one\n');
			write(doc, `${to}one/notes.typ`, mine);
			await commit(id, bo, 'x');
			const p = await pullNow(id);
			expect(p.places).toEqual([]);
			const k = how === 'title' ? '' : 'k/';
			expect(texts(doc)).toEqual({ [`${k}one/notes.typ`]: mine, [`${k}two/notes.typ`]: hers });
			await push(id);
			expect(there.files()).toEqual({
				[`${top}/${k}one/notes.typ`]: mine,
				[`${top}/${k}two/notes.typ`]: hers
			});
		}
	});
	test('what can’t be told apart is asked, not guessed', async () => {
		const { doc, id, there } = await equal({ 'a.typ': long, 'b.typ': long, 'main.typ': '' });
		there.commit('hers', {}, () => {
			there.git('mv', 'a.typ', 'x.typ');
			there.git('mv', 'b.typ', 'y.typ');
		});
		write(doc, 'a.typ', long.replace('line 1\n', 'mine\n'));
		const p = await pull(id, bo);
		expect(p.places.map((x) => [x.kind, x.path])).toEqual([['deleted', 'a.typ']]);
		await go(id, p, choose(p, 'ours'));
		expect(Object.keys(texts(doc))).toEqual(['a.typ', 'main.typ', 'x.typ', 'y.typ']);
	});

	test('two documents with one title never share a folder', async () => {
		const there = server.repo();
		there.commit('hers', { 'Heat/main.typ': 'from git\n' });
		const [a, b] = [1, 2].map((n) => make({ 'main.typ': `${n}\n` }, 'Heat', 'n3'));
		const { id } = await joined({ owner: 'n3' }, there);
		await commit(id, bo, 'only one', [a]);
		const p = await pull(id, bo);
		expect(p.places.map((x) => x.doc)).toEqual([a]);
		await go(id, p, choose(p, 'ours'));
		await commit(id, bo, 'all');
		await push(id);
		expect(there.files()).toEqual({ 'Heat/main.typ': '1\n', 'Heat (2)/main.typ': '2\n' });
		expect([texts(a), texts(b)]).toEqual([{ 'main.typ': '1\n' }, { 'main.typ': '2\n' }]);
	});
	test('connected again, each document finds its own folder', async () => {
		const a = make({ 'main.typ': 'one\n' }, 'Draft', 'n4');
		const b = make({ 'main.typ': 'two\n', 'b.typ': 'b' }, 'Heat', 'n4');
		const { id, there } = await joined({ owner: 'n4' });
		await commit(id, bo, 'x');
		setMeta(a, { title: 'Heat' });
		await commit(id, bo, 'y');
		await push(id);
		await disconnect(id);
		const again = await joined({ owner: 'n4' }, there);
		const p = await pullNow(again.id);
		expect([p.changes, p.places]).toEqual([[], []]);
		expect([texts(a), texts(b)]).toEqual([
			{ 'main.typ': 'one\n' },
			{ 'main.typ': 'two\n', 'b.typ': 'b' }
		]);
		expect(await status(repoById(again.id)!)).toMatchObject({ docs: [], ahead: 0 });
	});

	test('the same place in two documents: each has a choice of its own', async () => {
		const docs = ['A', 'B'].map((t) => make({ 'main.typ': 'v1\n' }, t, 'n5'));
		const { id, there } = await joined({ owner: 'n5' });
		await commit(id, bo, 'x');
		await push(id);
		there.commit('hers', { 'A/main.typ': 'v3\n', 'B/main.typ': 'v3\n' });
		for (const d of docs) write(d, 'main.typ', 'v2\n');
		const p = await pull(id, bo);
		const [x, y] = p.places.map((x) => x.key);
		expect(x).not.toBe(y);
		await go(id, p, { [x]: 'ours', [y]: 'theirs' });
		expect(docs.map((d) => texts(d)['main.typ'])).toEqual(['v2\n', 'v3\n']);
	});
	test('a choice doesn’t slip to a place that says the same', async () => {
		const { doc, id, there } = await equal({ 'main.typ': `x\n${long}x\n` });
		there.commit('hers', { 'main.typ': `her\n${long}her\n` });
		write(doc, 'main.typ', `mine\n${long}mine\n`);
		const p = await pull(id, bo);
		const choices = { [p.places[0].key]: 'theirs', [p.places[1].key]: 'ours' } as const;
		write(doc, 'main.typ', `mine, too\n${long}mine\n`);
		const again = await go(id, p, choices);
		expect(again.places.map((x) => x.choice)).toEqual([null, null]);
	});

	test('what is typed into a file while it is being deleted is asked about', async () => {
		const { doc, id, there } = await equal({ 'main.typ': 'a\n', 'old.typ': 'o\n' });
		there.commit('hers', { 'old.typ': null });
		const p = await pull(id, bo);
		let once = false;
		const late = await go(id, p, {}, () => {
			if (!once) edit(doc, (d) => file(d, 'old.typ').text!.insert(0, 'new '));
			return (once = true);
		});
		expect(late.done).toBe(false);
		expect(late.places).toMatchObject([{ kind: 'deleted', text: 'new o\n', choice: null }]);
		expect(texts(doc)['old.typ']).toBe('new o\n');
	});

	test('back from a repository of its own, while somebody worked in its folder', async () => {
		const { doc, id, there } = await equal({ 'main.typ': 'a\n' }, 'n6');
		make({ 'main.typ': 'b\n' }, 'B', 'n6');
		const own = await joined({ doc });
		await commit(id, bo, 'without Heat');
		await disconnect(own.id);
		there.commit('hers', { 'Heat/main.typ': 'ANA\n' });
		await pullNow(id);
		expect(texts(doc)).toEqual({ 'main.typ': 'ANA\n' });
		await push(id);
		expect(there.files()['Heat/main.typ']).toBe('ANA\n');
		expect(await status(repoById(id)!, doc)).toMatchObject({ files: [], ahead: 0 });
	});
	test('one that has left: what somebody has changed in its folder isn’t deleted unseen', async () => {
		const { doc, id, there } = await equal({ 'main.typ': 'a\n' }, 'n7');
		make({ 'main.typ': 'b\n' }, 'B', 'n7');
		setOwner(doc, 'n7-other');
		await commit(id, bo, 'without Heat');
		there.commit('hers', { 'Heat/main.typ': 'ANA\n' });
		await pullNow(id);
		await push(id);
		expect(there.files()).toEqual({ 'B/main.typ': 'b\n', 'Heat/main.typ': 'ANA\n' });
		expect(texts(doc)).toEqual({ 'main.typ': 'a\n' });
	});
	test('one that is given away during the pull isn’t changed', async () => {
		const { doc, id, there } = await equal({ 'main.typ': 'a\n' }, 'n8');
		there.commit('hers', { 'Heat/main.typ': 'ANA\n' });
		const p = await pull(id, bo);
		const doing = go(id, p, {}, () => {
			setOwner(doc, 'n8-other');
			return true;
		});
		await expect(doing).rejects.toThrow('left this repository');
		expect(texts(doc)).toEqual({ 'main.typ': 'a\n' });
	});

	test('odd commits: no date, one far away, strange letters', async () => {
		for (const date of ['', ' 316500000000 +0000', ' 1700000000 +0000']) {
			const { doc, id, there } = await equal({ 'main.typ': 'a\n' });
			there.commit('a\x1fb\x1ec', { 'b\x1e.txt': 'b', 'main.typ': 'b\n' });
			const c = there.git('cat-file', 'commit', 'HEAD').replace(/(committer .*>).*/, `$1${date}`);
			const at = join(there.at, 'odd');
			writeFileSync(at, c);
			const oid = there.git('hash-object', '-t', 'commit', '-w', '--literally', at).trim();
			there.git('push', '-q', '-f', 'origin', `${oid}:refs/heads/main`);
			write(doc, 'main.typ', 'c\n');
			const p = await pull(id, bo);
			expect(p.commits.map((c) => c.message)).toEqual(['a\x1fb\x1ec']);
			expect(p.places).toMatchObject([{ who: 'Ana Berg' }]);
			await go(id, p, choose(p, 'theirs'));
			expect((await status(repoById(id)!, doc)).log).toHaveLength(2);
		}
	});
	test('the folder with the copies is gone after a restore: a new key, and it goes on', async () => {
		const { doc, id, there } = await equal({ 'main.typ': 'a\n' });
		const { public_key } = repoById(id)!;
		rmSync(dirOf(id), { recursive: true });
		const s = await status(repoById(id)!, doc);
		expect(s.repo.key).not.toBe(public_key);
		expect(kinds(s.files)).toEqual(['new main.typ']);
		server.letIn(s.repo.key);
		await pullNow(id);
		expect(await status(repoById(id)!, doc)).toMatchObject({ files: [], ahead: 0, behind: 0 });
		expect(there.log()).toHaveLength(1);
	});

	test('a file grows too large there: it stays here, and theirs stays there', async () => {
		const { doc, id, there } = await equal({ 'main.typ': 'a\n', 'data.csv': 'a,b\n' });
		const large = 'a,b,c\n'.repeat(9e6);
		there.commit('hers', { 'data.csv': large, 'main.typ': 'b\n' });
		const p = await pullNow(id);
		expect([kinds(p.changes[0].files), p.left]).toEqual([['changed main.typ'], ['data.csv']]);
		expect(texts(doc)).toEqual({ 'main.typ': 'b\n', 'data.csv': 'a,b\n' });
		expect(await status(repoById(id)!, doc)).toMatchObject({ files: [], left: ['data.csv'] });
		write(doc, 'main.typ', 'c\n');
		await commit(id, bo, 'c');
		there.commit('hers', { 'x.typ': 'x' });
		await pullNow(id);
		await push(id);
		expect(there.files()['data.csv'].length).toBe(large.length);
		expect(there.files()['main.typ']).toBe('c\n');
		// small again: both are asked for
		there.commit('hers', { 'data.csv': 'a,b,c\n' });
		expect((await pull(id, bo)).places).toMatchObject([{ path: 'data.csv' }]);
	});
	test('only something with a dot is left there: the document stays', async () => {
		const { doc, id, there } = await equal({ 'main.typ': 'a\n' });
		there.commit('hers', { '.gitignore': 'x\n', 'main.typ': null });
		await pullNow(id);
		expect(texts(doc)).toEqual({ 'main.typ': 'a\n' });
		expect(await waiting(id, doc)).toEqual(['new main.typ']);
	});
	test('a file that stays out is in again under another name', async () => {
		const { doc, id, there } = await equal({ 'main.typ': 'a\n', 'data.csv': 'a,b\n' });
		there.commit('hers', { 'data.csv': null }, (d) => symlinkSync('main.typ', join(d, 'data.csv')));
		await pullNow(id);
		expect(await waiting(id, doc)).toEqual([]);
		edit(doc, (d) => rename(d, file(d, 'data.csv').id, 'mine.csv'));
		expect(await waiting(id, doc)).toEqual(['new mine.csv']);
		await commit(id, bo, 'mine');
		await push(id);
		expect(there.files()['mine.csv']).toBe('a,b\n');
	});
	test('a picture that never arrived here can be deleted there', async () => {
		const { doc, id, there } = await equal({ 'main.typ': 'a\n' });
		there.commit('hers', { 'a.png': new Uint8Array([137, 80, 78, 71, 0, 1]) });
		await pullNow(id);
		edit(doc, (d) => replaceFile(d, file(d, 'a.png').id, { blob: 'ab'.repeat(32) }));
		there.commit('hers', { 'a.png': null });
		await pullNow(id);
		expect(Object.keys(texts(doc))).toEqual(['main.typ']);
	});
	test('a file of ours that is too large stays out, and says so', async () => {
		const film = { path: 'film.bin', bytes: new Uint8Array(51 * 2 ** 20) };
		const doc = fromFiles('bo', 'Zip', [{ path: 'main.typ', bytes: Buffer.from('x\n') }, film]);
		const { id, there } = await joined({ doc });
		await commit(id, bo, 'x');
		await push(id);
		expect(there.files()).toEqual({ 'main.typ': 'x\n' });
		expect(await status(repoById(id)!, doc)).toMatchObject({ files: [], left: ['film.bin'] });
	});
	test('a merge doesn’t change mixed line ends of a file nobody has touched', async () => {
		const there = server.repo();
		const mixed = '1\r\n2\r\n3\n4\r\n';
		there.commit('hers', { 'mixed.csv': mixed, 'main.typ': 'a\n' });
		const doc = make({ 'main.typ': 'a\n', 'other.typ': 'o\n' });
		const { id } = await joined({ doc }, there);
		await pullNow(id);
		await commit(id, bo, 'x');
		await push(id);
		there.commit('hers', { 'main.typ': 'b\n' });
		write(doc, 'other.typ', 'o2\n');
		await commit(id, bo, 'o');
		await pullNow(id);
		await push(id);
		expect(there.files()['mixed.csv']).toBe(mixed);
	});
	test('a text with NULs in it is chosen as a whole', async () => {
		const { doc, id, there } = await equal({ 'main.typ': 'a\n', 'd.csv': 'a\0,\0b\0\n\0' });
		there.commit('hers', { 'd.csv': 'z\0,\0b\0\n\0' });
		write(doc, 'd.csv', 'a\0,\0c\0\n\0');
		const p = await pull(id, bo);
		expect(p.places).toMatchObject([{ kind: 'file', path: 'd.csv' }]);
		await go(id, p, choose(p, 'theirs'));
		expect(texts(doc)['d.csv']).toBe('z\0,\0b\0\n\0');
	});

	test('names that a server would refuse for ever stay out', async () => {
		const doc = make({ 'main.typ': 'a\n', '\u200c.git/config': 'x', '.g\u200cit/x': 'x' });
		const { id, there } = await joined({ doc });
		Bun.spawnSync(['git', '-C', there.at, 'config', 'receive.fsckObjects', 'true']);
		await commit(id, bo, 'x');
		await push(id);
		expect(there.files()).toEqual({ 'main.typ': 'a\n' });
	});
	test('long titles: whole characters, and no longer than a file system takes', async () => {
		make({ 'main.typ': 'a\n' }, `${'x'.repeat(99)}😀 end`, 'n9');
		make({ 'main.typ': 'b\n' }, '熱'.repeat(100), 'n9');
		make({ 'main.typ': 'c\n' }, '\u200c.git', 'n9');
		const { id, there } = await joined({ owner: 'n9' });
		await commit(id, bo, 'x');
		await push(id);
		expect(await status(repoById(id)!)).toMatchObject({ docs: [], ahead: 0 });
		expect(there.git('fsck', '--strict')).toBe('');
		for (const f of Object.keys(there.files()))
			expect(Buffer.byteLength(f.split('/')[0])).toBeLessThanOrEqual(255);
	});
	test('the reason of a server is shown, whatever words are in it', async () => {
		const { doc, id, there } = await equal({ 'main.typ': 'a\n' });
		write(doc, 'main.typ', 'b\n');
		await commit(id, bo, 'x');
		const hook = join(there.at, 'hooks/pre-receive');
		writeFileSync(hook, '#!/bin/sh\necho "Protected: reference not found"; exit 1\n', {
			mode: 0o755
		});
		await expect(push(id)).rejects.toThrow('Protected: reference not found');
	});
	test('disconnecting ends what is running, and nobody else waits for a slow server', async () => {
		const { doc, id } = await equal({ 'main.typ': 'a\n' });
		const other = await equal({ 'main.typ': 'a\n' });
		write(other.doc, 'main.typ', 'b\n');
		server.slow(10);
		const looks = [id, id, other.id].map((i) =>
			look(i).then(
				() => '',
				(e: Error) => e.message
			)
		);
		await Bun.sleep(300);
		const begun = Date.now();
		await disconnect(id);
		expect(await Promise.all(looks.slice(0, 2))).toEqual(
			Array(2).fill('It isn’t connected any more.')
		);
		expect(ownRepo(doc)).toBeNull();
		expect(existsSync(dirOf(id))).toBe(false);
		// a third one commits although all of this is slow
		const third = make({ 'main.typ': 'x' });
		server.slow(0);
		const j = await joined({ doc: third });
		await commit(j.id, bo, 'x');
		expect(Date.now() - begun).toBeLessThan(6000);
		await looks[2];
	});
	test('whoever may not any more neither commits nor pushes', async () => {
		const { doc, id, there } = await equal({ 'main.typ': 'a\n' });
		write(doc, 'main.typ', 'b\n');
		await expect(commit(id, bo, 'x', [doc], () => false)).rejects.toThrow('any more');
		expect((await status(repoById(id)!, doc)).ahead).toBe(0);
		await commit(id, bo, 'x');
		await expect(push(id, () => false)).rejects.toThrow('any more');
		expect(there.log()).toHaveLength(1);
	});
});
