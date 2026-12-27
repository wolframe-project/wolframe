// What the Git window knows and does (`components/git/`): for one document, or for all documents of
// the user or a team. Nothing happens by itself, except asking what there is.
import { toast } from 'svelte-sonner';
import { api, count, Failed } from './api.ts';
import type { Choice, GitAnswer, GitDoing, GitDot, GitJob, GitPlace, GitPull } from './git.ts';

/** `key`: the key once more, of one that is connected. */
export type View = 'main' | 'connect' | 'key' | 'name' | 'pull' | 'places';
type Trouble = { message: string; fault: string; what: GitDoing | null };

class Didnt extends Error {
	constructor(
		message: string,
		readonly fault: string
	) {
		super(message);
	}
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Git {
	/** Null: the window is closed. */
	view = $state<View | null>(null);
	answer = $state.raw<GitAnswer | null>(null);
	/** For the button in the top bar. */
	dot = $state.raw<GitDot | null>(null);
	/** Goes on when the window is closed. */
	doing = $state<GitDoing | null>(null);
	/** Asking the repository whether it has something new. */
	looking = $state(false);
	trouble = $state.raw<Trouble | null>(null);
	/** Stays when the window is closed. */
	message = $state('');

	/** What a pull would do. */
	pulling = $state.raw<GitPull | null>(null);
	choices = $state<Record<string, Choice>>({});
	/** The key of the place that is shown; none: the first that isn't decided. */
	place = $state('');
	/** Places that weren't there when the others were decided. */
	fresh = $state.raw<ReadonlySet<string>>(new Set());

	readonly state = $derived(this.answer?.state ?? null);
	/** Also what was started in another window, or by somebody else. */
	readonly busy = $derived(this.doing ?? this.state?.busy ?? null);
	readonly undecided = $derived(
		(this.pulling?.places ?? []).filter((p) => !this.choices[p.key]).length
	);
	#asked = 0;
	#closed = false;

	constructor(
		/** `/api/doc/<id>/git` or `/api/git` */
		readonly at: string,
		/** The team, if it is about all of its documents. */
		readonly team: string | null = null,
		/** Until the server has what was typed; false: it doesn't. */
		readonly settled: () => Promise<boolean> = async () => true
	) {}
	url(what = '', q: Record<string, string> = {}) {
		const all = new URLSearchParams({ ...q, ...(this.team ? { team: this.team } : {}) }).toString();
		return `${this.at}${what && `/${what}`}${all && `?${all}`}`;
	}

	/** Is something waiting? Quietly: it doesn't matter if it can't be asked. */
	refresh = async () => {
		try {
			this.dot = await api<GitDot>('GET', this.url('', { dot: '' }));
		} catch {
			// next time
		}
	};
	/** Somebody has committed, pushed or pulled. */
	changed = () => {
		void this.refresh();
		if (this.view === 'main' && !this.doing) void this.load().catch(() => {});
	};
	async load() {
		const n = ++this.#asked;
		const answer = await api<GitAnswer>('GET', this.url());
		if (n === this.#asked) this.answer = answer;
	}

	open = async () => {
		if (this.view) return;
		this.view = 'main';
		if (!this.doing) this.trouble = null;
		try {
			await this.settled();
			await this.load();
		} catch (e) {
			this.#failed(e, null);
			return;
		}
		if (!this.view) return;
		if (!this.state) this.view = 'connect';
		else if (this.busy) void this.#follow();
		else void this.look();
	};
	close = () => {
		this.view = null;
		this.pulling = null;
		this.choices = {};
		this.fresh = new Set();
		void this.refresh();
	};
	/** The page is left. */
	leave() {
		this.#closed = true;
		this.view = null;
	}

	/** Something that somebody else has started. */
	async #follow() {
		while (this.view && !this.doing && this.state?.busy) {
			await pause(1500);
			if (this.view && !this.doing) await this.load().catch(() => {});
		}
	}

	async #job<T>(what: GitDoing, body: unknown): Promise<T> {
		let job = await api<GitJob<T>>('POST', this.url(what), body);
		for (let missed = 0; !job.done;) {
			try {
				job = await api<GitJob<T>>('GET', this.url('job', { id: job.job }));
				missed = 0;
			} catch (e) {
				// (it goes on without us)
				if (this.#closed || !(e instanceof Failed) || e.status === 404 || ++missed > 20) throw e;
				await pause(2000);
			}
		}
		if (job.failed) {
			const site = (this.state?.repo ?? this.answer?.pending)?.site ?? 'The server';
			const message = job.failed.message.replace(/^The server(?= doesn’t)/, site);
			throw new Didnt(message, job.failed.fault);
		}
		return job.result as T;
	}
	#failed(e: unknown, what: GitDoing | null) {
		if (!(e instanceof Failed || e instanceof Didnt)) console.error(e);
		const message = (e as Error).message;
		this.trouble = { message, fault: e instanceof Didnt ? e.fault : 'other', what };
		if (!this.view && !this.#closed && what !== 'look') toast(message);
	}
	/** One at a time. Undefined: it failed, `trouble` says why. */
	async #run<T>(what: GitDoing, body: unknown = {}): Promise<T | undefined> {
		if (this.doing) return;
		this.doing = what;
		// (committing doesn't say anything about the other side)
		if (what !== 'commit' || this.trouble?.what !== 'look') this.trouble = null;
		try {
			return await this.#job<T>(what, body);
		} catch (e) {
			this.#failed(e, what);
		} finally {
			// (first what is there now, or the window shows for a moment what was)
			await this.load().catch(() => {});
			this.doing = null;
			void this.refresh();
		}
	}

	look = async () => {
		if (this.looking) return;
		this.looking = true;
		try {
			await this.#job('look', {});
			if (this.trouble?.what === 'look') this.trouble = null;
			if (!this.doing) await this.load();
		} catch (e) {
			this.#failed(e, 'look');
		} finally {
			this.looking = false;
		}
	};
	commit = async () => {
		const message = this.message.trim();
		if (!message || this.busy) return;
		if (!(await this.settled())) {
			this.trouble = {
				message: 'Not everything has been sent yet.',
				fault: 'other',
				what: 'commit'
			};
			return;
		}
		if ((await this.#run('commit', { message })) === undefined) return;
		this.message = '';
		if (!this.view) toast('Committed');
	};
	push = async () => {
		const n = this.state?.ahead ?? 0;
		if ((await this.#run('push')) === undefined) return;
		if (!this.view) toast(`Pushed ${count(n, 'commit')}`);
	};
	/** Only says what it would do. */
	pull = async () => {
		if (!(await this.settled())) {
			this.trouble = { message: 'Not everything has been sent yet.', fault: 'other', what: 'pull' };
			return;
		}
		const p = await this.#run<GitPull>('pull');
		if (!p || !this.view) return;
		if (!p.commits.length) {
			this.view = 'main';
			toast(`Nothing new at ${this.state?.repo.site ?? 'the repository'}`);
			return;
		}
		this.pulling = p;
		// (pulled once more: what still says the same is still decided)
		const keys = new Set(p.places.map((x) => x.key));
		this.choices = Object.fromEntries(Object.entries(this.choices).filter(([k]) => keys.has(k)));
		this.place = '';
		this.fresh = new Set();
		this.view = 'pull';
	};
	go = async () => {
		const was = this.pulling;
		if (!was || this.busy) return;
		const choices = $state.snapshot(this.choices);
		await this.settled(); // (what comes later is merged as well)
		const p = await this.#run<GitPull>('pull', { at: was.at, choices });
		if (!p) {
			if (!this.view || this.trouble?.fault !== 'changed') return;
			// (somebody else has looked there: once more, with the choices that still fit)
			await this.pull();
			if (this.view === 'pull') toast('There is something newer. Please look at it once more');
			return;
		}
		if (!p.done) {
			if (!this.view) return void toast('Not pulled: there is something new to decide');
			const old = new Set(was.places.map((x) => x.key));
			this.pulling = p;
			this.fresh = new Set(p.places.filter((x) => !old.has(x.key)).map((x) => x.key));
			this.place = [...this.fresh][0] ?? '';
			this.view = 'places';
			return;
		}
		if (this.view) this.close();
		const files = p.changes.reduce((n, c) => n + c.files.length, 0);
		const docs = p.changes.filter((c) => c.files.length).length;
		const where = this.state?.repo.shared && docs > 1 ? ` in ${count(docs, 'document')}` : '';
		const changed = files
			? `${count(files, 'file')}${where} ${files === 1 ? 'has' : 'have'} changed`
			: 'Nothing here has changed';
		toast(`Pulled ${count(p.commits.length, 'commit')}. ${changed}`);
	};
	choose = (p: GitPlace, c: Choice) => (this.choices[p.key] = c);

	// ---- connecting; these throw what went wrong ----

	connect = async (url: string) => {
		await api('POST', this.url(), { url });
		await this.load();
	};
	/** How many files are there already. */
	test = async (fingerprint?: string) => {
		this.doing = 'test';
		try {
			const { files } = await this.#job<{ files: number }>('test', { fingerprint });
			await this.load();
			void this.refresh();
			return files;
		} finally {
			this.doing = null;
		}
	};
	disconnect = async () => {
		await api('DELETE', this.url());
		this.answer = null;
		this.close();
	};
}
