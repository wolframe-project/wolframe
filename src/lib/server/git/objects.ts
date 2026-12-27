// Git's objects: files, trees and commits, written here directly and read through `git`.
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { mkdir, open, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { deflate, deflateSync } from 'node:zlib';
import { git, GitError } from './run.ts';

type Kind = 'blob' | 'tree' | 'commit';
const framed = (kind: Kind, bytes: Uint8Array) =>
	Buffer.concat([Buffer.from(`${kind} ${bytes.length}\0`), bytes]);
const hash = (bytes: Uint8Array) => new Bun.CryptoHasher('sha1').update(bytes).digest('hex');
/** What Git calls these bytes. */
export const oidOf = (bytes: Uint8Array | string, kind: Kind = 'blob') =>
	hash(framed(kind, typeof bytes === 'string' ? Buffer.from(bytes) : bytes));

const placeOf = (repo: string, oid: string) => {
	const dir = join(repo, 'objects', oid.slice(0, 2));
	return { dir, file: join(dir, oid.slice(2)) };
};
/** A small one. */
export function put(repo: string, bytes: Uint8Array | string, kind: Kind = 'blob'): string {
	const all = framed(kind, typeof bytes === 'string' ? Buffer.from(bytes) : bytes);
	const oid = hash(all);
	const { dir, file } = placeOf(repo, oid);
	if (!existsSync(file)) {
		mkdirSync(dir, { recursive: true });
		const part = `${file}.part`; // never half an object under its name
		writeFileSync(part, deflateSync(all, { level: 1 }), { flush: true });
		renameSync(part, file);
	}
	return oid;
}
const pressed = promisify(deflate);
const HANDS = 8;
/** Many, or longer ones: the disk may be slow, and nobody's typing waits for it. */
export async function putAll(
	repo: string,
	all: Iterable<{ oid: string; bytes: () => Uint8Array | string; kind?: Kind }>
) {
	const left = [...new Map([...all].map((o) => [o.oid, o])).values()];
	const hand = async () => {
		for (let o = left.pop(); o; o = left.pop()) {
			const { dir, file } = placeOf(repo, o.oid);
			if (existsSync(file)) continue;
			const b = o.bytes();
			const whole = framed(o.kind ?? 'blob', typeof b === 'string' ? Buffer.from(b) : b);
			if (hash(whole) !== o.oid) throw new Error(`${o.oid}: not the bytes that were expected`);
			const small = await pressed(whole, { level: 1 });
			await mkdir(dir, { recursive: true });
			const part = `${file}.part`; // never half an object under its name
			const f = await open(part, 'w');
			try {
				await f.writeFile(small);
				await f.sync();
			} finally {
				await f.close();
			}
			await rename(part, file);
		}
	};
	await Promise.all(Array.from({ length: HANDS }, hand));
}
/** Large ones, from files: `git` does the work, and typing goes on meanwhile. */
export async function putFiles(repo: string, paths: string[]) {
	if (!paths.length) return;
	await git(['hash-object', '-w', '--no-filters', '--stdin-paths'], {
		repo,
		input: paths.join('\n') + '\n'
	});
}

/** One file of a commit. Paths are bytes for Git: `raw` has one character for each. */
export type Entry = {
	raw: string;
	/** Null if the bytes aren't UTF-8. */
	path: string | null;
	mode: string;
	type: string;
	oid: string;
	size: number;
};
export const raw = (path: string) => Buffer.from(path).toString('latin1');
function utf8(raw: string): string | null {
	try {
		return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
			Buffer.from(raw, 'latin1')
		);
	} catch {
		return null;
	}
}

/** All files of a commit, and the names of its folders' trees. */
export async function list(repo: string, commit: string | null) {
	const entries: Entry[] = [];
	const trees = new Set<string>();
	if (!commit) return { entries, trees };
	const { out } = await git(['ls-tree', '-r', '-t', '-l', '-z', '--full-tree', commit], {
		repo,
		most: 2 ** 24 // some 200,000 files: a small repository can unpack to millions
	});
	for (const line of out.toString('latin1').split('\0')) {
		if (!line) continue;
		const tab = line.indexOf('\t');
		const [mode, type, oid, size] = line.slice(0, tab).split(/ +/);
		const path = line.slice(tab + 1);
		if (type === 'tree') trees.add(oid);
		else entries.push({ raw: path, path: utf8(path), mode, type, oid, size: Number(size) || 0 });
	}
	return { entries, trees };
}

type Node = Map<string, { mode: string; oid: string } | Node>;
/** Writes the tree with these files, and returns its name. `there` are trees it has already. */
export async function putTree(
	repo: string,
	files: { raw: string; mode: string; oid: string }[],
	there: Set<string> = new Set()
): Promise<string> {
	const fresh: { oid: string; bytes: () => Uint8Array; kind: Kind }[] = [];
	const root: Node = new Map();
	for (const { raw, mode, oid } of files) {
		const steps = raw.split('/');
		let at = root;
		for (const s of steps.slice(0, -1)) {
			let next = at.get(s);
			if (!(next instanceof Map)) at.set(s, (next = new Map()));
			at = next;
		}
		at.set(steps.at(-1)!, { mode, oid });
	}
	const write = (node: Node): string => {
		const rows = [...node].map(([name, v]) => {
			const dir = v instanceof Map;
			return {
				name,
				key: dir ? `${name}/` : name, // the order Git wants
				mode: dir ? '40000' : v.mode.replace(/^0+/, ''),
				oid: dir ? write(v) : v.oid
			};
		});
		rows.sort((a, b) => (a.key < b.key ? -1 : 1));
		const bytes = Buffer.concat(
			rows.flatMap((r) => [
				Buffer.from(`${r.mode} ${r.name}\0`, 'latin1'),
				Buffer.from(r.oid, 'hex')
			])
		);
		const oid = oidOf(bytes, 'tree');
		if (!there.has(oid)) fresh.push({ oid, bytes: () => bytes, kind: 'tree' });
		return oid;
	};
	const top = write(root);
	await putAll(repo, fresh);
	return top;
}

export type Author = { name: string; email: string };
const inLine = (s: string) => s.replace(/[<>\p{Cc}]+/gu, ' ').trim();
export function putCommit(
	repo: string,
	tree: string,
	parents: string[],
	who: Author,
	message: string,
	at = new Date()
): string {
	const by = `${inLine(who.name) || 'Unknown'} <${inLine(who.email)}> ${Math.floor(at.getTime() / 1000)} +0000`;
	const lines = [
		`tree ${tree}`,
		...parents.map((p) => `parent ${p}`),
		`author ${by}`,
		`committer ${by}`
	];
	const text = message.replace(/\r\n?/g, '\n').replaceAll('\0', '').trim();
	return put(repo, `${lines.join('\n')}\n\n${text}\n`, 'commit');
}

/** What is in these files. */
export async function read(repo: string, oids: Iterable<string>): Promise<Map<string, Buffer>> {
	const all = [...new Set(oids)];
	const got = new Map<string, Buffer>();
	if (!all.length) return got;
	const { out } = await git(['cat-file', '--batch'], { repo, input: all.join('\n') + '\n' });
	let at = 0;
	for (const oid of all) {
		const end = out.indexOf(10, at);
		const [, kind, size] = out.toString('latin1', at, end).split(' ');
		if (kind !== 'blob') throw new GitError('The copy of the repository here is damaged.');
		got.set(oid, out.subarray(end + 1, end + 1 + Number(size)));
		at = end + 1 + Number(size) + 1;
	}
	return got;
}
