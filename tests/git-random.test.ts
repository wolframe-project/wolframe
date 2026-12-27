// Both sides change things at random. In the end nothing that was written is missing, and both have
// the same. SEED=… runs one again, ROUNDS=… more of them.
import './setup.ts';
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test';
import * as Y from 'yjs';
import type { Choice } from '../src/lib/git.ts';
import { addText, files, removeFile, rename } from '../src/lib/project.ts';
import { db } from '../src/lib/server/db.ts';
import { append, create, filesOf, setMeta, state } from '../src/lib/server/docs.ts';
import {
	commit,
	connect,
	fingerprint,
	pull,
	push,
	status,
	test as tested
} from '../src/lib/server/git/repo.ts';
import { placesAt, repoById } from '../src/lib/server/git/store.ts';
import { gitServer } from './git-server.ts';

const bo = { name: 'bo', display: 'Bo' };
// (on a busy computer; at the limit Bun would also end the `sshd` of the other tests)
setDefaultTimeout(60_000);
let server: Awaited<ReturnType<typeof gitServer>>;
beforeAll(async () => void (server = await gitServer()));
afterAll(() => server.down());

function random(seed: number) {
	let s = seed;
	const next = () => {
		s = (s + 0x6d2b79f5) | 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
	};
	return {
		below: (n: number) => Math.floor(next() * n),
		of: <T>(l: T[]) => l[Math.floor(next() * l.length)],
		maybe: (p: number) => next() < p
	};
}

async function round(seed: number, single: boolean) {
	const r = random(seed);
	let n = 0;
	/** Every line is there once; those that somebody has deleted with their file may be gone. */
	const lines = new Set<string>();
	const line = (who: string) => {
		const l = `${who}${++n} ${r.of(['some words', 'ü 😀', '= Title', '$x$', ''])}`;
		lines.add(l);
		return l;
	};
	const deleted = (text: string) => text.split('\n').forEach((l) => lines.delete(l));
	const owner = `r${seed}`;
	const docs = Array.from({ length: single ? 1 : 3 }, (_, i) =>
		create(
			'bo',
			// (in some rounds all have the same title)
			seed % 3 ? `Doc ${i}` : 'Doc',
			(d) => {
				for (const f of ['main.typ', 'a/b.typ', 'c.bib'])
					addText(d, f, Array.from({ length: 6 }, () => line('start')).join('\n') + '\n');
			},
			owner
		)
	);
	const there = server.repo();
	const { id, public_key, host_key } = await connect(
		'bo',
		single ? { doc: docs[0] } : { owner },
		there.url
	);
	server.letIn(public_key);
	await tested(id, fingerprint(host_key!));
	await commit(id, bo, 'start');
	await push(id);

	const insert = (text: string, who: string) => {
		const all = text.split('\n');
		all.splice(r.below(all.length), 0, line(who));
		return all.join('\n');
	};
	const here = () => {
		const doc = r.of(docs);
		if (!single && r.maybe(0.15)) return setMeta(doc, { title: `Doc ${r.of(['', ++n])}` });
		const d = new Y.Doc();
		Y.applyUpdate(d, state(doc).update);
		const sv = Y.encodeStateVector(d);
		const all = files(d);
		const f = r.of(all);
		const what = r.below(10);
		if (what === 0) rename(d, f.id, `new${++n}.typ`);
		else if (what === 1 && all.length > 1) {
			deleted(f.text!.toString());
			removeFile(d, f.id);
		} else if (what === 2) addText(d, `${r.of(['x', 'y/x', 'Main'])}${n}.typ`, `${line('new')}\n`);
		else {
			const [was, to] = [f.text!.toString(), insert(f.text!.toString(), 'here')];
			let i = 0;
			while (i < was.length && was[i] === to[i]) i++;
			f.text!.insert(i, to.slice(i, i + to.length - was.length));
		}
		append(doc, 'bo', Y.encodeStateAsUpdate(d, sv));
	};
	const afar = () => {
		const all = there.files();
		const names = Object.keys(all);
		const f = r.of(names);
		const what = r.below(10);
		const folder = f.includes('/') && !single ? `${f.split('/')[0]}/` : '';
		if (what === 0) there.commit('mv', { [f]: null, [`${folder}far${++n}.typ`]: all[f] });
		else if (what === 1 && names.filter((x) => x.startsWith(folder)).length > 1) {
			deleted(all[f]);
			there.commit('rm', { [f]: null });
		} else if (what === 2)
			there.commit('new', { [`${folder}${r.of(['x', 'z/x'])}${n}.typ`]: `${line('far-new')}\n` });
		else there.commit('edit', { [f]: insert(all[f], 'far') });
	};
	const get = async () => {
		let p = await pull(id, bo);
		if (!p.commits.length) return;
		for (let i = 0; !p.done; i++) {
			if (i > 5) throw new Error('never done');
			// both, and never what was deleted
			const choices: Record<string, Choice> = Object.fromEntries(
				p.places.map((x) => [
					x.key,
					x.kind === 'deleted' ? (x.by === 'ours' ? 'theirs' : 'ours') : 'both'
				])
			);
			p = await pull(id, bo, { at: p.at, choices, may: () => true });
		}
	};
	const nothing = (e: Error) => {
		if (!/nothing to|Pull first/.test(e.message)) throw e;
	};
	for (let i = 0; i < 14; i++) {
		const what = r.below(10);
		if (what < 4) here();
		else if (what < 7) afar();
		else if (what === 7) await get();
		else if (what === 8)
			await commit(id, bo, 'some', single || r.maybe(0.4) ? undefined : [r.of(docs)]).catch(
				nothing
			);
		else {
			const row = repoById(id)!;
			const points = db.query('SELECT repo, id, n, places FROM repo_points WHERE repo = ?').all(id);
			await push(id).catch(nothing);
			if (r.maybe(0.7)) continue;
			// the server stops before it knows that it is done
			db.run('UPDATE repos SET remote = ? WHERE id = ?', [row.remote, id]);
			db.run('DELETE FROM repo_points WHERE repo = ?', [id]);
			for (const p of points)
				db.run(
					'INSERT INTO repo_points (repo, id, n, places) VALUES (?, ?, ?, ?)',
					Object.values(p as object)
				);
		}
	}
	await get();
	await commit(id, bo, 'end').catch(nothing);
	await push(id).catch(nothing);

	const s = await status(repoById(id)!, single ? docs[0] : undefined);
	expect({ files: s.files, docs: s.docs, ahead: s.ahead, behind: s.behind }).toEqual({
		...{ files: [], docs: [], ahead: 0, behind: 0 }
	});
	const mine = Object.fromEntries(
		docs.flatMap((d) => {
			const { folder } = placesAt(id, repoById(id)!.head)!.find((p) => p.doc === d)!;
			return filesOf(d).map((f) => [folder ? `${folder}/${f.path}` : f.path, f.text!.toString()]);
		})
	);
	const theirs = there.files();
	for (const f of Object.keys(theirs))
		// a folder whose document has moved on, with files somebody has put there meanwhile
		if (!(f in mine)) throw new Error(`${f} is only there`);
	expect(theirs).toEqual(mine);
	const have = new Set(Object.values(mine).flatMap((t) => t.split('\n')));
	expect([...lines].filter((l) => !have.has(l))).toEqual([]);
	there.git('fetch', '-q');
	expect(there.git('fsck', '--strict')).toBe('');
}

const from = Number(process.env.SEED ?? 1);
const rounds = Number(process.env.ROUNDS ?? (process.env.SEED ? 1 : 6));
for (let i = from; i < from + rounds; i++)
	test(`at random, ${i}`, () => round(i, i % 2 === 0), 60_000);
