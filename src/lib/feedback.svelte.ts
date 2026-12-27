// The feedback dialog's state (`Feedback.svelte`), and how much of it the admins haven't read.
import { mode } from 'mode-watcher';
import { api } from './api.ts';
import { contextOf, type Site } from './about.ts';
import { MAX_COPY, pack, type Context, type Kind } from './report.ts';
import { trail } from './trail.ts';

const DRAFT = 'wolframe:feedback';

let site: Site | null = null;
/** A page says what it is; for an effect, which gets the way back. */
export function hereIs(s: Site) {
	site = s;
	return () => {
		if (site === s) site = null;
	};
}

class Feedback {
	open = $state(false);
	/** What was written survives closing and reloading, but isn't there for the next person. */
	kind = $state<Kind>('Problem');
	text = $state('');
	#user = '';
	picture = $state.raw<Uint8Array<ArrayBuffer> | null>(null);
	/** As it was when the dialog was opened: what it shows is what is sent. */
	context = $state.raw<Context>({ rows: [], faults: [], trail: [] });
	doc = $state<string>();
	/** A copy can be made of the document that is open. */
	canCopy = $state(false);
	ticked = $state(false);
	copy = $state.raw<{ bytes: Uint8Array<ArrayBuffer>; says: string } | null>(null);
	/** Over what can be sent. */
	tooBig = $state(false);
	copying = $state(false);
	sending = $state(false);
	failed = $state('');
	#site: Site | null = null;
	/** Which copy is wanted: an older one that arrives late is not. */
	#asked = 0;
	#stop: AbortController | null = null;

	show = () => {
		if (this.open) return;
		this.#site = site;
		const place = site?.place() ?? { page: document.title || 'Wolframe' };
		const same = !!place.doc && place.doc === this.doc;
		this.context = contextOf(place, {
			path: location.pathname,
			at: new Date(),
			build: __BUILD__,
			agent: navigator.userAgent,
			width: innerWidth,
			height: innerHeight,
			dark: mode.current === 'dark',
			language: navigator.language,
			trail: trail()
		});
		this.doc = place.doc;
		this.canCopy = !!site?.copy;
		this.failed = '';
		// (sending failed before: the tick stays, but the copy is of now)
		void this.tick(same && this.canCopy && this.ticked);
		this.open = true;
	};
	/** Who writes here: only their own draft comes back. */
	belongsTo(user: string) {
		this.#user = user;
		try {
			const kept = JSON.parse(sessionStorage.getItem(DRAFT) ?? '{}');
			if (kept.user === user) [this.kind, this.text] = [kept.kind, kept.text];
			else sessionStorage.removeItem(DRAFT);
		} catch {
			// nothing there
		}
	}
	/** Signed out. */
	forget() {
		[this.kind, this.text, this.picture] = ['Problem', '', null];
		this.keep();
	}
	keep() {
		try {
			const { kind, text } = this;
			if (!text) return sessionStorage.removeItem(DRAFT);
			sessionStorage.setItem(DRAFT, JSON.stringify({ user: this.#user, kind, text }));
		} catch {
			// not allowed to keep anything: it stays as long as the tab does
		}
	}

	async tick(on: boolean) {
		const n = ++this.#asked;
		this.failed = '';
		[this.ticked, this.copy, this.tooBig, this.copying] = [on, null, false, on];
		if (!on) return;
		try {
			const copy = await this.#site!.copy!();
			if (n !== this.#asked) return;
			if (copy.bytes.length > MAX_COPY) [this.ticked, this.tooBig] = [false, true];
			else this.copy = copy;
		} catch (e) {
			if (n !== this.#asked) return;
			this.ticked = false;
			this.failed = `The copy can't be made: ${(e as Error).message}`;
		}
		this.copying = false;
	}
	/** Everything that goes along; the row about the copy only with a copy. */
	get along(): Context {
		const { context, copy } = this;
		return copy ? { ...context, rows: [...context.rows, ['Copy', copy.says]] } : context;
	}

	/** Closes it; what is on its way is stopped, and stays as a draft. */
	cancel() {
		this.#stop?.abort();
		this.open = false;
	}
	/** True: it has arrived. */
	async send(): Promise<boolean> {
		if (this.sending || this.copying || !this.text.trim()) return false;
		this.sending = true;
		this.failed = '';
		const { kind, text, doc, along, picture, copy } = this;
		const stop = (this.#stop = new AbortController());
		try {
			await api(
				'POST',
				'/api/feedback',
				pack({ kind, text, doc, context: along }, picture, copy?.bytes),
				stop.signal
			);
		} catch (e) {
			if (!stop.signal.aborted) this.failed = (e as Error).message;
			return false;
		} finally {
			this.sending = false;
		}
		this.open = false;
		this.doc = undefined;
		this.forget();
		void this.tick(false);
		return true;
	}
}
export const feedback = new Feedback();

// ---- for the admins ----

const OFTEN = 5 * 60_000;
let asked = Date.now();
/** Reports that nobody has opened. */
export const news = $state({ fresh: 0 });
export async function lookForNews(now = false) {
	if (!now && Date.now() - asked < OFTEN) return;
	asked = Date.now();
	const n = await api<number>('GET', '/api/admin/feedback/fresh').catch(() => null);
	if (n !== null) news.fresh = n;
}
