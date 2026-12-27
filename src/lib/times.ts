// The time of a talk: how long each slide was shown, and afterwards how that compares with earlier talks
// (never while it goes on: that would only make nervous). All in milliseconds while it runs, in whole
// seconds once it is kept.

/** What is kept of a talk. */
export type Run = {
	id: string;
	/** When it began. */
	at: string;
	/** Seconds. */
	planned: number | null;
	slides: { title: string; seconds: number }[];
};
export type Clock = {
	/** For each slide. */
	spent: number[];
	/** Since when the current slide counts; null: it doesn't. */
	since: number | null;
	/** When it was started first; null: not yet. */
	began: number | null;
};

export const MAX_SLIDES = 1000;
export const MAX_TITLE = 200;
/** Shorter ones were only a look. */
export const SHORTEST = 30;
const DAY = 86_400;

export const newClock = (): Clock => ({ spent: [], since: null, began: null });

/** What has passed is counted for this slide, and it goes on with `next` (null: it doesn't). */
function count(c: Clock, slide: number, now: number, since: number | null): Clock {
	const spent = [...c.spent];
	// (the clock of a computer can also be set back)
	if (c.since !== null) spent[slide] = (spent[slide] ?? 0) + Math.max(0, now - c.since);
	return { ...c, spent: Array.from(spent, (t) => t ?? 0), since };
}
export const start = (c: Clock, now: number): Clock =>
	c.since === null ? { ...c, since: now, began: c.began ?? now } : c;
export const pause = (c: Clock, slide: number, now: number) => count(c, slide, now, null);
/** From one slide to another. Going on starts the time if nobody has. */
export function move(c: Clock, from: number, to: number, now: number): Clock {
	if (from === to) return c;
	if (c.began === null) return to > from ? start(c, now) : c;
	return count(c, from, now, c.since === null ? null : now);
}
export const spentOn = (c: Clock, slide: number, current: number, now: number) =>
	(c.spent[slide] ?? 0) + (slide === current && c.since !== null ? Math.max(0, now - c.since) : 0);
export const total = (c: Clock, now: number) =>
	c.spent.reduce((sum, t) => sum + (t ?? 0), 0) +
	(c.since !== null ? Math.max(0, now - c.since) : 0);

/** For each of `to` its place in `from`, or -1: slides are found again by their titles in their order.
 *  Between two that are found, as many as were there before are the same with another title. */
export function match(from: string[], to: string[]): number[] {
	const [n, m] = [from.length, to.length];
	const best = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
	for (let i = n - 1; i >= 0; i--)
		for (let j = m - 1; j >= 0; j--)
			best[i][j] =
				from[i] === to[j] ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
	const out = new Array<number>(m).fill(-1);
	let [i, j] = [0, 0];
	let [i0, j0] = [0, 0];
	const between = (i1: number, j1: number) => {
		if (i1 - i0 === j1 - j0) for (let k = 0; j0 + k < j1; k++) out[j0 + k] = i0 + k;
	};
	while (i < n && j < m)
		if (from[i] === to[j]) {
			between(i, j);
			out[j++] = i++;
			[i0, j0] = [i, j];
		} else if (best[i + 1][j] >= best[i][j + 1]) i++;
		else j++;
	between(n, m);
	return out;
}
/** The slides have changed meanwhile: each keeps its time. That of slides that are gone counts for the
 *  one before, or the total would get smaller. */
export function moved(c: Clock, from: string[], to: string[]): Clock {
	const places = match(from, to);
	const spent = to.map(() => 0);
	from.forEach((_, i) => {
		let at = -1;
		for (let j = 0; j < places.length; j++) if (places[j] >= 0 && places[j] <= i) at = j;
		if (spent.length) spent[Math.max(0, at)] += c.spent[i] ?? 0;
	});
	return { ...c, spent };
}

/** Seconds, as `readRun` takes them; null: there is no planned length. */
export const plannedOf = (minutes: number | null) =>
	minutes && minutes > 0 && minutes * 60 <= DAY ? Math.round(minutes * 60) || null : null;

/** What is kept, or null when it was only a look. `slide`: the one that is shown, whose time still goes
 *  on. The seconds add up to the total. */
export function runOf(
	running: Clock,
	slide: number,
	titles: string[],
	planned: number | null,
	now: number
): Run | null {
	const c = pause(running, slide, now);
	if (c.began === null || total(c, now) < SHORTEST * 1000) return null;
	if (c.spent.filter((t) => t > 0).length < 2) return null;
	let sum = 0;
	let given = 0;
	const slides = titles.slice(0, MAX_SLIDES).map((title, i) => {
		sum += c.spent[i] ?? 0;
		const seconds = Math.round(sum / 1000) - given;
		given += seconds;
		return { title: title.slice(0, MAX_TITLE), seconds };
	});
	return { id: crypto.randomUUID(), at: new Date(c.began).toISOString(), planned, slides };
}

/** Exactly what `runOf` makes, or null. */
export function readRun(sent: unknown): Run | null {
	const r = sent as Partial<Run> | null;
	const whole = (n: unknown, most: number): n is number =>
		Number.isSafeInteger(n) && (n as number) >= 0 && (n as number) <= most;
	if (typeof r !== 'object' || !r) return null;
	const { id, at, planned, slides } = r;
	if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) return null;
	if (typeof at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(at)) return null;
	if (Number.isNaN(Date.parse(at))) return null;
	if (planned !== null && !whole(planned, DAY)) return null;
	if (!Array.isArray(slides) || !slides.length || slides.length > MAX_SLIDES) return null;
	const all: Run['slides'] = [];
	for (const s of slides as Partial<Run['slides'][0]>[]) {
		if (typeof s?.title !== 'string' || s.title.length > MAX_TITLE) return null;
		if (!whole(s.seconds, 7 * DAY)) return null;
		all.push({ title: s.title, seconds: s.seconds });
	}
	return { id, at, planned, slides: all };
}
export const lengthOf = (run: Run) => run.slides.reduce((sum, s) => sum + s.seconds, 0);

/** "8:42", "1:02:07". Seconds. */
export function clock(seconds: number): string {
	const s = Math.max(0, Math.floor(seconds));
	const two = (n: number) => String(n).padStart(2, '0');
	const [h, m] = [Math.floor(s / 3600), Math.floor(s / 60) % 60];
	return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

/** Earlier talks beside this one. In seconds; `slides` and `gone` add up to `seconds`. */
export type Before = {
	/** For each slide of this one; null: they didn't have it. */
	slides: (number | null)[];
	/** On slides that aren't there any more. */
	gone: number;
	seconds: number;
};
/** One earlier talk, or the average of several. A slide that a talk never got to doesn't count there: one
 *  that was broken off would make the average shorter. */
export function before(run: Run, earlier: Run[]): Before {
	const titles = run.slides.map((s) => s.title);
	const times = titles.map((): number[] => []);
	let gone = 0;
	for (const e of earlier) {
		const places = match(
			e.slides.map((s) => s.title),
			titles
		);
		places.forEach((p, i) => p >= 0 && e.slides[p].seconds && times[i].push(e.slides[p].seconds));
		const found = new Set(places);
		gone += e.slides.reduce((sum, s, i) => sum + (found.has(i) ? 0 : s.seconds), 0);
	}
	const slides = times.map((t) =>
		t.length ? Math.round(t.reduce((sum, s) => sum + s, 0) / t.length) : null
	);
	gone = Math.round(gone / Math.max(1, earlier.length));
	return { slides, gone, seconds: slides.reduce((sum: number, s) => sum + (s ?? 0), gone) };
}
/** Less isn't worth a word. */
const NOTICEABLE = 5;
/** The slides that took longer than before, and those that went faster: the largest differences first. */
export function differences(run: Run, was: Before, most = 3) {
	const all = run.slides
		.map((s, slide) => ({ slide, by: s.seconds - (was.slides[slide] ?? s.seconds) }))
		.filter(({ slide, by }) => run.slides[slide].seconds > 0 && Math.abs(by) >= NOTICEABLE)
		.sort((a, b) => Math.abs(b.by) - Math.abs(a.by));
	const only = (longer: boolean) =>
		all
			.filter((d) => d.by > 0 === longer)
			.slice(0, most)
			.map((d) => d.slide);
	return { longer: only(true), faster: only(false) };
}
/** The slides that took longest. */
export const longest = (run: Run, most = 6) =>
	run.slides
		.map((s, slide) => ({ slide, seconds: s.seconds }))
		.filter((s) => s.seconds > 0)
		.sort((a, b) => b.seconds - a.seconds)
		.slice(0, most)
		.map((s) => s.slide);
