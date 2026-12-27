// A talk: what the presenter's window works on, as the document's page does on `Workspace`. The slides
// are drawn once, at the beginning, and kept: whatever happens to the document, the server or the
// compiler meanwhile, the talk goes on.
import { toast } from 'svelte-sonner';
import * as Y from 'yjs';
import { api, attempt } from './api.ts';
import { openCore, type Compiler } from './core/client.svelte.ts';
import type { Slide } from './core/types.ts';
import { Images, taker, type Sheet } from './drawn.ts';
import { become, whatChanges } from './history.ts';
import { files, mainOf } from './project.ts';
import { letFill, openSlides, SLIDES } from './screens.ts';
import type { DocInfo } from './server/docs.ts';
import { holdOpen, onSignOut } from './signout.ts';
import { noteIn } from './speak.ts';
import * as stage from './stage.ts';
import { openDoc, type Sync } from './sync.ts';
import * as talk from './talk.ts';
import * as times from './times.ts';
import { noted } from './trail.ts';
import * as unsent from './unsent.ts';

export type Page = Sheet & {
	/** For a thumbnail; null: not made yet. */
	small: string | null;
};
export type Deck = {
	id: number;
	slides: Slide[];
	titles: string[];
	pages: Page[];
	images: Images;
	/** … as they are sent to the other window. */
	blobs: Blob[];
	/** As the document says. */
	minutes: number | null;
	/** How a note is written in it. */
	note: string;
};

/** What a reload brings back. */
type Kept = {
	run: string;
	channel: string;
	at: talk.Spot;
	clock: times.Clock;
	planned: number | null;
	strokes: Record<number, stage.Stroke[]>;
	/** The main file, if the server can't be asked. */
	main?: string | null;
	/** The document as it is presented, in base64; not there if it is too large. */
	doc?: string;
};
const LONGEST = 3_000_000;
const PING = 2000;
/** So many without an answer: the window isn't there any more. */
const SILENT = 3;

export class Present {
	readonly sync: Sync;
	info = $state.raw<DocInfo | null>(null);
	deck = $state.raw<Deck | null>(null);
	/** Pages drawn so far, while the first slides are made. */
	made = $state.raw<[number, number] | null>(null);
	/** Nothing to show: the document has never compiled, or has no pages. */
	empty = $state(false);
	at = $state.raw<talk.Spot>({ slide: 0, step: 0 });
	clock = $state.raw(times.newClock());
	/** Seconds. */
	planned = $state<number | null>(null);
	/** Goes on with the seconds. */
	now = $state(Date.now());

	black = $state(false);
	tool = $state<talk.Tool | null>(null);
	colour = $state<stage.Stroke['colour']>('red');
	pointer = $state.raw<stage.Point | null>(null);
	frame = $state.raw<stage.Frame | null>(null);
	/** By slide: a drawing stays with all steps of it. */
	#strokes = $state.raw<Record<number, stage.Stroke[]>>({});
	/** The number that is being typed. */
	typed = $state('');
	overview = $state(false);
	/** The slide that Enter would take there. */
	picked = $state(0);

	/** Somebody has changed the document since. */
	changed = $state(false);
	taking = $state(false);
	/** The window with the slides. `closed`: not by us. */
	slides = $state<'none' | 'open' | 'closed'>('none');
	/** This window shows the slides itself, in full screen. */
	here = $state(false);
	/** Its times are shown: the talk is over, or one from before. */
	after = $state.raw<times.Run | null>(null);
	/** The newest first; null until they are here. */
	runs = $state.raw<times.Run[] | null>(null);

	current = $derived(this.deck?.slides[this.at.slide]);
	step = $derived(this.current?.steps[this.at.step]);
	next = $derived.by((): talk.Spot | null => {
		if (!this.deck) return null;
		const next = talk.forward(this.deck.slides, this.at);
		return next === this.at ? null : next;
	});
	drawing = $derived(this.#strokes[this.at.slide] ?? []);
	begun = $derived(this.clock.began !== null);
	running = $derived(this.clock.since !== null);
	total = $derived(times.total(this.clock, this.now) / 1000);
	onThis = $derived(times.spentOn(this.clock, this.at.slide, this.at.slide, this.now) / 1000);

	#compiler: Compiler | null = null;
	/** What is presented: the document as it was. */
	#shown = new Y.Doc();
	#run: string = crypto.randomUUID();
	#name: string;
	#channel: BroadcastChannel;
	#window: Window | null = null;
	/** It is on another screen, but doesn't fill it yet. */
	#fill = false;
	#full = false;
	#unanswered = 0;
	#gone: ReturnType<typeof setTimeout> | undefined;
	#look: ReturnType<typeof setTimeout> | undefined;
	#keeping: ReturnType<typeof setTimeout> | undefined;
	#drag: { from: stage.Point; frame: stage.Frame | null; far: boolean } | null = null;
	#line = false;
	#kept: string | undefined;
	#closed = false;
	/** Somebody signs out: nothing of the talk stays in this browser. */
	#signedOut = false;
	/** A file couldn't be fetched. */
	#missing = false;
	#mainFile: string | null | undefined;
	/** On the slide, one after the other. */
	#clicks: Promise<void> = Promise.resolve();
	#release: () => void;
	#heard: () => void;
	#stop: () => void;
	#timers: ReturnType<typeof setInterval>[];

	/** `page`: where to begin, from 0. */
	constructor(
		readonly user: string,
		readonly id: string,
		page = 0
	) {
		this.sync = openDoc(user, id);
		this.#release = holdOpen(user);
		this.#heard = onSignOut(user, () => {
			this.#signedOut = true;
			this.#forget();
		});
		const kept = this.#keptBefore();
		this.#name = kept?.channel ?? stage.newName();
		if (kept) {
			this.#run = kept.run;
			this.at = kept.at;
			this.clock = kept.clock;
			this.planned = kept.planned;
			this.#strokes = kept.strokes;
			// (written down when the window was left)
			unsent.drop(user, this.#run);
		}
		this.#channel = stage.channel(this.#name);
		this.#channel.addEventListener('message', this.#onMessage);
		this.#timers = [
			setInterval(() => (this.now = Date.now()), 250),
			setInterval(() => this.#ping(), PING)
		];
		this.#stop = $effect.root(() => {
			// (without slides nothing is said: after a reload the projector keeps what it has)
			$effect(() => {
				if (this.deck) this.#say(this.#show());
			});
			$effect(() => {
				if (this.deck) this.#say({ is: 'strokes', strokes: this.drawing });
			});
			$effect(() => {
				void [this.at, this.clock, this.planned, this.#strokes];
				clearTimeout(this.#keeping);
				this.#keeping = setTimeout(() => this.#keep(), 300);
			});
		});
		window.addEventListener('pagehide', this.#onLeave);
		this.#say({ is: 'there' });
		void this.#open(page, kept).catch((e) => {
			this.made = null;
			this.empty = !this.deck;
			throw e;
		});
		void unsent.send(user).then(() => this.#loadRuns());
	}

	// ---- the slides ----

	async #open(page: number, kept: Kept | null) {
		this.info = await api<DocInfo>('GET', `/api/doc/${this.id}`).catch(() => null);
		this.#mainFile = this.info ? this.info.main : kept?.main;
		if (kept?.doc)
			Y.applyUpdate(
				this.#shown,
				Uint8Array.from(atob(kept.doc), (c) => c.charCodeAt(0))
			);
		else {
			await this.#here();
			become(this.#shown, this.sync.doc);
		}
		if (this.#closed) return;
		this.#compiler = openCore(this.#shown, () => this.#main(), this.#blob, this.id);
		let deck: Deck | null;
		while (!(deck = await this.#draw((n, of) => (this.made = [n, of])))) {
			if (this.#closed) return;
			this.made = null;
			this.empty = true;
			await new Promise((r) => setTimeout(r, 2000));
			if (this.#closed) return;
			// somebody may have written the first slide, or the server is there again
			if (!kept?.doc) become(this.#shown, this.sync.doc);
			if (!this.#missing) continue;
			this.#missing = false;
			this.#compiler.close();
			this.#compiler = openCore(this.#shown, () => this.#main(), this.#blob, this.id);
		}
		if (this.#closed) return void deck.images.close();
		this.made = null;
		this.empty = false;
		this.planned ??= times.plannedOf(deck.minutes);
		this.#take(deck);
		if (!kept) this.at = talk.spotOf(deck.slides, page) ?? talk.first(deck.slides);
		this.#kept = kept?.doc ?? this.#write();
		this.#keep();
		this.sync.doc.getMap('files').observeDeep(this.#onChange);
		this.#onChange();
	}
	#main = () => mainOf(files(this.#shown), this.#mainFile);
	/** Until the server's state is here, or it is clear that the copy of this browser has to do. */
	async #here() {
		for (let i = 0; i < 100 && !this.#closed; i++) {
			const { status, ready } = this.sync;
			if (ready && (status === 'saved' || i > 60 || (status !== 'saving' && i > 10))) return;
			if (status === 'refused') return;
			await new Promise((r) => setTimeout(r, 50));
		}
		await this.sync.loaded.catch(() => {});
	}
	#blob = async (hash: string): Promise<Uint8Array | null> => {
		const url = `/api/doc/${this.id}/blob/${hash}`;
		try {
			const r = noted(await fetch(url, { redirect: 'manual' }), url);
			if (r.ok) return new Uint8Array(await r.arrayBuffer());
		} catch (e) {
			this.#missing = true;
			throw e;
		}
		this.#missing = true;
		return null;
	};
	/** All pages of what has just been compiled; null: there are none. */
	async #draw(made?: (n: number, of: number) => void): Promise<Deck | null> {
		const c = this.#compiler!;
		// (a compiler that has crashed starts again, and knows nothing at first)
		for (let i = 0; i < 5 && !this.#closed; i++) {
			await c.idle();
			const infos = c.pages;
			if (!infos.length) return null;
			const found = await c.slides();
			if (!found?.slides.length) continue;
			const { take, images: blobs } = taker();
			const svgs: string[] = [];
			for (let p = 0; p < infos.length; p++) {
				made?.(p, infos.length);
				const svg = await c.svg(p);
				if (svg === null || infos !== c.pages) break;
				svgs.push(take(svg));
			}
			if (svgs.length < infos.length) continue;
			const images = new Images();
			blobs.forEach((b, n) => images.add(n, b));
			return {
				id: Math.max(Date.now(), (this.deck?.id ?? 0) + 1),
				slides: found.slides,
				titles: found.slides.map((s) => s.title),
				minutes: found.minutes,
				note: noteIn(this.#shown),
				images,
				blobs,
				pages: svgs.map((svg, p) => ({
					svg,
					width: infos[p].width,
					height: infos[p].height,
					small: null
				}))
			};
		}
		return null;
	}
	#take(deck: Deck) {
		const old = this.deck;
		this.deck = deck;
		const slides = deck.slides.length;
		if (this.at.slide >= slides || this.at.step >= deck.slides[this.at.slide].steps.length)
			this.at = { slide: Math.min(this.at.slide, slides - 1), step: 0 };
		this.#sendDeck();
		// (its images may still be on their way to the screen)
		if (old) setTimeout(() => old.images.close(), 10_000);
		// the thumbnails, once the first slide is there
		setTimeout(async () => {
			const small = await deck.images.small(deck.pages);
			if (this.deck?.id !== deck.id || this.#closed) return;
			this.deck = { ...this.deck, pages: deck.pages.map((p, i) => ({ ...p, small: small[i] })) };
		}, 300);
	}
	/** It has changed; later than this nothing more is looked at until it is taken over. */
	#onChange = () => {
		clearTimeout(this.#look);
		if (this.changed) return;
		this.#look = setTimeout(() => {
			this.changed = whatChanges(this.#shown, this.sync.doc).length > 0;
		}, 500);
	};
	/** The slides become what the document is now. Slide, times and drawings stay with their slides. */
	async takeOver() {
		if (this.taking || !this.deck) return;
		this.taking = true;
		try {
			const info = await api<DocInfo>('GET', `/api/doc/${this.id}`).catch(() => null);
			if (info) {
				this.info = info;
				this.#mainFile = info.main;
			}
			const doc = this.#write();
			become(this.#shown, this.sync.doc);
			const c = this.#compiler!;
			await c.idle();
			const wrong = c.failure || c.problems.some((p) => p.severity === 'error');
			const deck = wrong ? null : await this.#draw();
			if (this.#closed) return void deck?.images.close();
			if (!deck)
				return void toast('The document has an error. The slides stay as they are.', {
					id: 'take'
				});
			const old = this.deck;
			const places = times.match(old.titles, deck.titles);
			const here = places.indexOf(this.at.slide);
			const now = Date.now();
			const clock = this.running ? times.pause(this.clock, this.at.slide, now) : this.clock;
			const moved = times.moved(clock, old.titles, deck.titles);
			const strokes: Record<number, stage.Stroke[]> = {};
			places.forEach((from, to) => {
				if (from >= 0 && this.#strokes[from]) strokes[to] = this.#strokes[from];
			});
			this.clock = this.running ? times.start(moved, now) : moved;
			this.#strokes = strokes;
			this.at = {
				slide: here >= 0 ? here : Math.min(this.at.slide, deck.slides.length - 1),
				step: this.at.step
			};
			this.#take(deck);
			this.#kept = this.#write() ?? doc;
			this.#keep();
			this.changed = false;
			this.#onChange();
		} finally {
			this.taking = false;
		}
	}

	// ---- going on ----

	go(to: talk.Spot) {
		if (!this.deck || to === this.at) return;
		const now = Date.now();
		// (a step on the same slide starts the time, too)
		const on = to.slide === this.at.slide && to.step > this.at.step && !this.begun;
		this.clock = on
			? times.start(this.clock, now)
			: times.move(this.clock, this.at.slide, to.slide, now);
		this.now = now;
		if (to.slide !== this.at.slide) {
			this.frame = null;
			this.#line = false;
		}
		this.#drag = null;
		this.at = to;
		this.black = false;
	}
	act = (action: talk.Action) => {
		const all = this.deck?.slides;
		if (!all || this.after) return;
		if (typeof action === 'object') {
			this.typed = (this.typed + action.digit).slice(-4);
			return;
		}
		const now = Date.now();
		const typed = this.typed;
		if (action !== 'erase' && action !== 'nothing') this.typed = '';
		if (this.overview && !typed && this.#inOverview(action)) return;
		switch (action) {
			case 'forward':
				return this.go(talk.forward(all, this.at));
			case 'back':
				return this.go(talk.back(all, this.at));
			case 'next':
				return this.go(talk.nextSlide(all, this.at));
			case 'previous':
				return this.go(talk.previousSlide(all, this.at));
			case 'first':
				return this.go(talk.first(all));
			case 'last':
				return this.go(talk.last(all));
			case 'overview':
				this.picked = this.at.slide;
				return void (this.overview = !this.overview);
			case 'black':
				this.pointer = null;
				return void (this.black = !this.black);
			case 'pointer':
			case 'pen':
			case 'magnifier':
				return this.#use(this.tool === action ? null : action);
			case 'undo':
				return this.#draws(this.drawing.slice(0, -1));
			case 'wipe':
				return this.#draws([]);
			case 'start':
				return void (this.clock = times.start(this.clock, now));
			case 'pause':
				this.clock = this.running
					? times.pause(this.clock, this.at.slide, now)
					: times.start(this.clock, now);
				return;
			case 'reset':
				return this.#reset();
			case 'escape':
				if (typed) return;
				if (this.overview) return void (this.overview = false);
				if (this.frame) return void (this.frame = null);
				if (this.tool) return this.#use(null);
				return void (this.black = false);
			case 'erase':
				return void (this.typed = typed.slice(0, -1));
			case 'enter': {
				const slide = Number(typed) - 1;
				if (all[slide]) this.pick(slide);
			}
		}
	};
	/** The arrows go over the slides there, Enter takes one. */
	#inOverview(action: talk.Action): boolean {
		const last = this.deck!.slides.length - 1;
		const by: Partial<Record<string, number>> = { forward: 1, back: -1, next: 1, previous: -1 };
		if (typeof action === 'string' && by[action])
			this.picked = Math.min(last, Math.max(0, this.picked + by[action]));
		else if (action === 'first') this.picked = 0;
		else if (action === 'last') this.picked = last;
		else if (action === 'enter') this.pick(this.picked);
		else return false;
		return true;
	}
	pick(slide: number) {
		this.overview = false;
		this.go({ slide, step: 0 });
		// (also when it is the same slide: that is what was asked for)
		this.black = false;
	}
	#reset() {
		const [clock, now] = [this.clock, Date.now()];
		if (clock.began === null) return;
		const { slide } = this.at;
		this.clock = times.newClock();
		toast('The time is back at 0:00', {
			id: 'reset',
			duration: 15_000,
			action: {
				label: 'Undo',
				onClick: () => {
					// (what has passed since then belongs to it too)
					const back = clock.since === null ? clock : times.pause(clock, slide, now);
					this.clock = clock.since === null ? back : { ...back, since: now };
				}
			}
		});
	}

	// ---- pointer, pen, magnifier ----

	#use(tool: talk.Tool | null) {
		this.tool = tool;
		this.pointer = this.#drag = null;
		this.#line = false;
		if (tool !== 'magnifier') this.frame = null;
	}
	#draws(strokes: stage.Stroke[]) {
		this.#line = false;
		if (strokes.length === this.drawing.length) return;
		this.#strokes = { ...this.#strokes, [this.at.slide]: strokes };
	}
	/** The mouse on the slide. `far`: in the slides' window, which may show only a part of it. */
	mouse(what: stage.Mouse, at: stage.Point, far = false) {
		if (this.black || this.after || !this.deck) return;
		const on = far ? stage.through(this.frame, at) : at;
		if (this.tool === 'pointer') this.pointer = what === 'out' ? null : on;
		else if (this.tool === 'pen') this.#pen(what, on);
		else if (this.tool === 'magnifier') this.#magnify(what, far ? at : on, far);
		else if (what === 'down')
			this.#clicks = this.#clicks.then(() => this.#click(on, far)).catch(() => {});
	}
	#pen(what: stage.Mouse, at: stage.Point) {
		if (what === 'down') {
			this.#draws([...this.drawing, { colour: this.colour, points: [at] }]);
			this.#line = true;
		} else if (what !== 'move') this.#line = false;
		else if (this.#line) {
			const line = this.drawing.at(-1)!;
			if (!stage.farEnough(line.points.at(-1), at)) return;
			const strokes = this.drawing.with(-1, { ...line, points: [...line.points, at] });
			this.#strokes = { ...this.#strokes, [this.at.slide]: strokes };
		}
	}
	#magnify(what: stage.Mouse, at: stage.Point, far: boolean) {
		if (what === 'down') {
			const inside = this.frame && (far || stage.inFrame(this.frame, at));
			this.#drag = { from: at, frame: inside ? this.frame : null, far };
			if (!inside) this.frame = null;
		} else if (what === 'up') this.#drag = null;
		else if (what === 'move' && this.#drag) {
			const { from, frame } = this.#drag;
			if (!frame) return void (this.frame = stage.frameOf(from, at));
			// (large, the slide is what is pulled, not the frame)
			const by = far ? -frame.size : 1;
			this.frame = stage.moveFrame(frame, (at[0] - from[0]) * by, (at[1] - from[1]) * by);
		}
	}
	/** A link on the slide; beside one a click on the projector goes on, here it does nothing. */
	async #click([x, y]: stage.Point, far: boolean) {
		const { at, deck } = this;
		if (!deck || this.after) return;
		const page = talk.pageAt(deck.slides, at)!;
		const { width, height } = deck.pages[page];
		// The talk doesn't wait for the compiler, which may be busy, or have other pages already.
		const jump = this.taking
			? null
			: await Promise.race([
					this.#compiler?.fromClick(page, x * width, y * height),
					new Promise<null>((r) => setTimeout(() => r(null), 300))
				]);
		if (this.at !== at || this.deck?.id !== deck.id) return;
		if (jump && 'url' in jump) {
			// (never over the slides)
			if (!far && /^https?:/.test(jump.url)) window.open(jump.url, '_blank', 'noopener');
			return;
		}
		const spot = jump && 'place' in jump && talk.spotOf(deck.slides, jump.place.page);
		if (spot) this.go(spot);
		else if (far) this.act('forward');
	}

	// ---- the slides' window ----

	/** From a click: browsers open windows only then. */
	async show() {
		const url = `/d/${this.id}/slides#${this.#name}`;
		const { window: w, placed } = await openSlides(url, SLIDES + this.#name);
		if (!w) return void toast('The browser has blocked the window. Allow it for this site.');
		this.#window = w;
		this.#fill = placed;
		if (this.slides === 'closed') this.slides = 'none';
	}
	/** A key or a click here: the window on the projector may use it to fill its screen. */
	touched = () => {
		if (this.#fill && !this.#full && this.#window && this.slides === 'open') letFill(this.#window);
	};
	#say(m: stage.FromPresenter) {
		if (!this.#closed) this.#channel.postMessage(m);
	}
	#show(): stage.FromPresenter {
		const page = this.deck && !this.after ? talk.pageAt(this.deck.slides, this.at) : null;
		return {
			is: 'show',
			deck: this.deck?.id ?? 0,
			page,
			black: this.black,
			pointer: this.pointer,
			frame: this.frame,
			mouse: this.tool
		};
	}
	#sendDeck() {
		const { id, pages, blobs } = this.deck!;
		blobs.forEach((blob, image) => this.#say({ is: 'image', deck: id, image, blob }));
		pages.forEach(({ svg, width, height }, page) =>
			this.#say({ is: 'page', deck: id, page, width, height, svg })
		);
		this.#say(this.#show());
		this.#say({ is: 'strokes', strokes: this.drawing });
	}
	#ping() {
		if (this.slides === 'open' && (this.#window?.closed || ++this.#unanswered > SILENT))
			this.slides = 'closed';
		this.#say({ is: 'there' });
	}
	#onMessage = ({ data }: MessageEvent) => {
		const m = stage.fromStage(data);
		if (!m) return;
		if (m.is === 'closed') {
			// (it may only be loaded again)
			clearTimeout(this.#gone);
			this.#gone = setTimeout(() => {
				if (this.slides === 'open') this.slides = 'closed';
			}, 1500);
			return;
		}
		clearTimeout(this.#gone);
		this.#unanswered = 0;
		this.slides = 'open';
		if (m.is === 'here') {
			this.#full = m.full;
			if (m.full) this.#fill = false; // whoever leaves it then wants to
			if (this.deck && m.deck !== this.deck.id) this.#sendDeck();
		} else if (m.is === 'action') this.act(m.action);
		else this.mouse(m.what, m.at, true);
	};

	// ---- the end, and earlier talks ----

	async #loadRuns() {
		const runs = await api<times.Run[]>('GET', `/api/doc/${this.id}/runs`).catch(() => null);
		const waiting = unsent.of(this.user, this.id);
		if (runs || waiting.length)
			this.runs = [...waiting.filter((w) => !runs?.some((r) => r.id === w.id)), ...(runs ?? [])];
	}
	#result(): times.Run | null {
		const run =
			this.deck &&
			times.runOf(this.clock, this.at.slide, this.deck.titles, this.planned, Date.now());
		return run && { ...run, id: this.#run };
	}
	/** The slides go, the times are kept. */
	async end() {
		const run = this.#result();
		this.#say({ is: 'end' });
		this.slides = 'none';
		this.#window = null;
		this.clock = times.newClock();
		this.#strokes = {};
		this.#use(null);
		this.black = this.overview = false;
		this.typed = '';
		this.at = this.deck ? talk.first(this.deck.slides) : this.at;
		this.#run = crypto.randomUUID();
		if (!run) return void toast('Too short to keep its times', { id: 'short' });
		unsent.keep(this.user, this.id, run);
		this.runs = [run, ...(this.runs ?? [])];
		this.after = run;
		await unsent.send(this.user);
	}
	async remove(run: times.Run) {
		await attempt(async () => {
			unsent.drop(this.user, run.id);
			await api('DELETE', `/api/doc/${this.id}/runs/${run.id}`);
			this.runs = this.runs?.filter((r) => r.id !== run.id) ?? null;
			this.after = this.runs?.[0] ?? null;
		});
	}

	// ---- a reload, or a window closed by mistake ----

	get #key() {
		return `${unsent.TALK}${this.user}:${this.id}`;
	}
	#keptBefore(): Kept | null {
		try {
			return JSON.parse(sessionStorage.getItem(this.#key) ?? 'null');
		} catch {
			return null;
		}
	}
	#forget() {
		try {
			sessionStorage.removeItem(this.#key);
		} catch {
			// switched off
		}
	}
	#write(): string | undefined {
		const bytes = Y.encodeStateAsUpdate(this.#shown);
		if (bytes.length > LONGEST) return;
		let s = '';
		for (let i = 0; i < bytes.length; i += 8192)
			s += String.fromCharCode(...bytes.subarray(i, i + 8192));
		return btoa(s);
	}
	#keep() {
		clearTimeout(this.#keeping);
		if (!this.deck || this.#closed || this.#signedOut) return;
		const kept: Kept = {
			run: this.#run,
			channel: this.#name,
			at: this.at,
			clock: this.clock,
			planned: this.planned,
			strokes: this.#strokes,
			main: this.#mainFile,
			doc: this.#kept
		};
		try {
			sessionStorage.setItem(this.#key, JSON.stringify(kept));
		} catch {
			// too large, or switched off: a reload then takes the document as it is now
			try {
				sessionStorage.setItem(this.#key, JSON.stringify({ ...kept, doc: undefined }));
			} catch {
				// it begins anew
			}
		}
	}
	/** The window is closed or loaded again, nobody can say which: the times are written down, and taken
	 *  back if it comes again. */
	#onLeave = () => {
		if (this.#signedOut) return;
		this.#keep();
		const run = this.#result();
		if (run) unsent.keep(this.user, this.id, run);
	};

	async close() {
		if (this.begun) this.#onLeave();
		else this.#forget();
		this.#closed = true;
		window.removeEventListener('pagehide', this.#onLeave);
		this.#timers.forEach(clearInterval);
		for (const t of [this.#gone, this.#look, this.#keeping]) clearTimeout(t);
		this.#stop();
		this.#heard();
		this.#channel.close();
		this.#compiler?.close();
		this.deck?.images.close();
		await this.sync.close();
		this.#release();
	}
}
