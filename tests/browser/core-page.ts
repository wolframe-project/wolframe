// The page of core.ts: the compiler with a document, without the app around it.
import { flushSync } from 'svelte';
import * as Y from 'yjs';
import { openCore, type Compiler } from '../../src/lib/core/client.svelte.ts';
import { addBlob, addText, files, removeFile, rename } from '../../src/lib/project.ts';

// so that a crash can be made
const workers: Worker[] = [];
const Real = Worker;
globalThis.Worker = class extends Real {
	constructor(url: string | URL, o?: WorkerOptions) {
		super(url, o);
		workers.push(this);
	}
};

const doc = new Y.Doc();
let main = '';
let c: Compiler;
const file = (path: string) => files(doc).find((f) => f.path === path)!;
const text = (path: string) => file(path).text!;
const blobs = new Map<string, Uint8Array>();

const t = {
	doc,
	workers,
	/** Files don't arrive before this. */
	hold: Promise.resolve() as Promise<unknown>,
	text,
	open(all: Record<string, string>) {
		for (const [p, s] of Object.entries(all)) addText(doc, p, s);
		main = file('main.typ').id;
		c = openCore(
			doc,
			() => main,
			async (hash) => {
				await t.hold;
				return blobs.get(hash) ?? null;
			}
		);
		Object.assign(t, { c });
	},
	/** What is shown once everything so far has been compiled. */
	async now() {
		await c.idle();
		flushSync();
		return {
			pages: c.pages.length,
			hashes: c.pages.map((p) => p.hash),
			problems: c.problems.map((p) => p.message),
			failure: c.failure
		};
	},
	add: (path: string, s: string) => void addText(doc, path, s),
	async addBlob(path: string, url: string) {
		const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
		const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex();
		blobs.set(hash, bytes);
		addBlob(doc, path, hash);
	},
	rename: (from: string, to: string) => rename(doc, file(from).id, to),
	remove: (path: string) => removeFile(doc, file(path).id),
	/** Random edits in random files, in bursts; the core's text and ours afterwards. */
	async random(n: number, paths: string[]) {
		let seed = 7;
		const r = (k: number) => {
			seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
			return (seed >> 8) % k;
		};
		const bits = ['a', 'ü ', '😀', '👩‍👩‍👧', '\n\n', '= T\n', '$x$', '#', '[', '𝒳y'];
		for (let i = 0; i < n; i++) {
			const x = text(paths[r(paths.length)]);
			const at = r(x.length + 1);
			doc.transact(() => {
				if (r(3) === 0) x.delete(at, Math.min(r(6), x.length - at));
				else x.insert(at, bits[r(bits.length)]);
				if (r(5) === 0) x.insert(r(x.length + 1), '😀');
			});
			if (r(8) === 0) await new Promise((ok) => setTimeout(ok, r(30)));
		}
		await c.idle();
		return Promise.all(
			paths.map(async (p) => ({ p, core: await c.text('/' + p), ours: text(p).toString() }))
		);
	}
};
Object.assign(window, { t });
