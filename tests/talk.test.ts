// Going through slides, the keys, and the time.
import { describe, expect, test } from 'bun:test';
import type { Slide } from '../src/lib/core/types.ts';
import * as talk from '../src/lib/talk.ts';
import * as times from '../src/lib/times.ts';

let page = 0;
const slide = (steps: number, hidden = false): Slide => ({
	title: '',
	hidden,
	steps: Array.from({ length: steps }, () => ({ page: page++, notes: [] }))
});
page = 0;
const all = [slide(1), slide(3), slide(1, true), slide(2)];
const at = (slide: number, step = 0) => ({ slide, step });

describe('going through', () => {
	test('forward, step by step, past hidden slides, and it stays at the end', () => {
		const seen = [talk.first(all)];
		for (let i = 0; i < 8; i++) seen.push(talk.forward(all, seen.at(-1)!));
		expect(seen.map((s) => `${s.slide}.${s.step}`).join(' ')).toBe(
			'0.0 1.0 1.1 1.2 3.0 3.1 3.1 3.1 3.1'
		);
		expect(talk.last(all)).toEqual(at(3, 1));
	});
	test('back comes to the last step of the slide before', () => {
		expect(talk.back(all, at(3))).toEqual(at(1, 2));
		expect(talk.back(all, at(0))).toEqual(at(0));
	});
	test('whole slides', () => {
		expect(talk.nextSlide(all, at(1, 1))).toEqual(at(3));
		expect(talk.previousSlide(all, at(3, 1))).toEqual(at(1));
		expect(talk.previousSlide(all, at(0))).toEqual(at(0));
		expect(talk.nextSlide(all, at(3))).toEqual(at(3));
	});
	test('from a hidden slide it goes on', () => {
		expect(talk.forward(all, at(2))).toEqual(at(3));
		expect(talk.back(all, at(2))).toEqual(at(1, 2));
	});
	test('pages', () => {
		expect(talk.pageAt(all, at(3, 1))).toBe(6);
		expect(talk.spotOf(all, 6)).toEqual(at(3, 1));
		expect(talk.spotOf(all, 99)).toBeNull();
	});
	test('nothing to show', () => {
		for (const go of [talk.forward, talk.back, talk.nextSlide, talk.previousSlide])
			expect(go([], at(0))).toEqual(at(0));
		expect(talk.first([])).toEqual(at(0));
		expect(talk.last([slide(2, true)])).toEqual(at(0, 1));
	});
});

describe('keys', () => {
	const key = (key: string, more = {}) =>
		talk.actionOf({
			key,
			...{ shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, repeat: false },
			...more
		});
	test('those of the README', () => {
		for (const k of ['ArrowRight', 'ArrowDown', ' ', 'PageDown']) expect(key(k)).toBe('forward');
		for (const k of ['ArrowLeft', 'ArrowUp', 'PageUp']) expect(key(k)).toBe('back');
		expect(key('ArrowRight', { shiftKey: true })).toBe('next');
		expect(key('ArrowLeft', { shiftKey: true })).toBe('previous');
		expect(['b', 'B', '.'].map((k) => key(k))).toEqual(['black', 'black', 'black']);
		expect(key('7')).toEqual({ digit: '7' });
		expect(key('z', { metaKey: true })).toBe('undo');
	});
	test('those of the browser stay its own, and a key that is held does one thing once', () => {
		expect(key('r', { ctrlKey: true })).toBeNull();
		expect(key('p', { metaKey: true })).toBeNull();
		expect(key('Tab')).toBeNull();
		expect(key('b', { repeat: true })).toBe('nothing');
		expect(key('ArrowRight', { repeat: true })).toBe('forward');
		expect(key('F5')).toBe('nothing');
	});
});

describe('time', () => {
	const S = 1000;
	test('each slide has its own, also when it is visited twice', () => {
		let c = times.start(times.newClock(), 0);
		c = times.move(c, 0, 1, 10 * S);
		c = times.move(c, 1, 0, 25 * S);
		c = times.move(c, 0, 2, 30 * S);
		expect(c.spent).toEqual([15 * S, 15 * S]);
		expect(times.spentOn(c, 2, 2, 34 * S)).toBe(4 * S);
		expect(times.total(c, 34 * S)).toBe(34 * S);
	});
	test('a pause doesn’t count, and slides can be changed in it', () => {
		let c = times.start(times.newClock(), 0);
		c = times.pause(c, 0, 5 * S);
		c = times.move(c, 0, 3, 50 * S);
		expect(times.total(c, 60 * S)).toBe(5 * S);
		c = times.start(c, 100 * S);
		c = times.pause(c, 3, 101 * S);
		expect(c.spent).toEqual([5 * S, 0, 0, 1 * S]);
		expect(c.began).toBe(0);
	});
	test('going on starts it, going back doesn’t', () => {
		expect(times.move(times.newClock(), 2, 1, 5).began).toBeNull();
		const c = times.move(times.newClock(), 0, 1, 5 * S);
		expect(times.total(c, 7 * S)).toBe(2 * S);
		expect(times.spentOn(c, 0, 1, 7 * S)).toBe(0);
	});
	test('a computer whose clock goes back', () => {
		const c = times.start(times.newClock(), 10 * S);
		expect(times.total(c, 5 * S)).toBe(0);
		expect(times.pause(c, 0, 5 * S).spent).toEqual([0]);
	});
	test('slides are found again by their titles', () => {
		expect(times.match(['a', 'b', 'c'], ['a', 'x', 'b', 'c'])).toEqual([0, -1, 1, 2]);
		expect(times.match(['a', 'b', 'c'], ['a', 'c'])).toEqual([0, 2]);
		expect(times.match(['a', 'b', 'c'], ['a', 'B', 'c'])).toEqual([0, 1, 2]);
		expect(times.match(['', '', 'c'], ['', '', '', 'c'])).toEqual([0, 1, -1, 2]);
		expect(times.match([], ['a'])).toEqual([-1]);
	});
	test('taking over changed slides loses no time', () => {
		const c = { spent: [1, 2, 4, 8], since: null, began: 0 };
		expect(times.moved(c, ['a', 'b', 'c', 'd'], ['n', 'a', 'd', 'e']).spent).toEqual([0, 7, 8, 0]);
		expect(times.moved(c, ['a', 'b', 'c', 'd'], ['x']).spent).toEqual([15]);
	});
	const run = (...slides: [string, number][]): times.Run => ({
		id: crypto.randomUUID(),
		at: '2026-12-18T16:02:00.000Z',
		planned: null,
		slides: slides.map(([title, seconds]) => ({ title, seconds }))
	});
	test('beside the last talk', () => {
		const now = run(['a', 25], ['new', 40], ['c', 30], ['d', 0]);
		const last = run(['a', 20], ['old', 7], ['older', 8], ['c', 38], ['d', 9]);
		const was = times.before(now, [last]);
		expect(was).toEqual({ slides: [20, null, 38, 9], gone: 15, seconds: 82 });
		expect(was.seconds).toBe(times.lengthOf(last));
		// (what wasn't shown this time isn't faster)
		expect(times.differences(now, was)).toEqual({ longer: [0], faster: [2] });
	});
	test('the average, where a talk was broken off', () => {
		const now = run(['a', 10], ['b', 10], ['c', 10]);
		const was = times.before(now, [
			run(['a', 20], ['b', 60], ['c', 31]),
			run(['a', 30], ['b', 0], ['c', 0]),
			run(['a', 10], ['b', 50], ['c', 30])
		]);
		expect(was).toEqual({ slides: [20, 55, 31], gone: 0, seconds: 106 });
		expect(times.differences(now, was, 2).faster).toEqual([1, 2]);
	});
	test('nothing to compare with', () => {
		const now = run(['a', 10], ['b', 30], ['c', 0]);
		expect(times.before(now, []).slides).toEqual([null, null, null]);
		expect(times.differences(now, times.before(now, []))).toEqual({ longer: [], faster: [] });
		expect(times.longest(now)).toEqual([1, 0]);
	});
	test('what is kept adds up', () => {
		const c = { spent: [10_400, 10_400, 10_400], since: null, began: 0 };
		const r = times.runOf(c, 0, ['a', 'b', 'c', 'd'], 1200, 0)!;
		expect(r.slides.map((s) => s.seconds)).toEqual([10, 11, 10, 0]);
		expect(times.lengthOf(r)).toBe(31);
		expect(times.readRun(JSON.parse(JSON.stringify(r)))).toEqual(r);
	});
	test('the slide that is shown at the end has its time', () => {
		const c = { spent: [60_000, 60_000], since: 1_000_000, began: 0 };
		const r = times.runOf(c, 2, ['a', 'b', 'c'], null, 1_300_000)!;
		expect(r.slides.map((s) => s.seconds)).toEqual([60, 60, 300]);
	});
	test('a planned length', () => {
		expect([8.2, 12.34, 1440, 1500, 0, 0.001, -1, NaN, null].map(times.plannedOf)).toEqual([
			492,
			740,
			86_400,
			null,
			null,
			null,
			null,
			null,
			null
		]);
	});
	test('a look isn’t a run', () => {
		const c = (...spent: number[]) => ({ spent, since: null, began: 0 });
		expect(times.runOf(c(29_000, 500), 0, ['a', 'b'], null, 0)).toBeNull();
		expect(times.runOf(c(90_000), 0, ['a', 'b'], null, 0)).toBeNull();
		expect(times.runOf(times.newClock(), 0, ['a'], null, 0)).toBeNull();
	});
	test('as it is written', () => {
		expect([0, 59.9, 522, 3727, -5].map(times.clock)).toEqual([
			'0:00',
			'0:59',
			'8:42',
			'1:02:07',
			'0:00'
		]);
	});
});
