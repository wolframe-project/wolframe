// What the two windows of a talk say to each other, and the places on a slide.
import { describe, expect, test } from 'bun:test';
import * as stage from '../src/lib/stage.ts';

describe('places', () => {
	const r = { left: 100, top: 50, width: 800, height: 450 };
	test('shares of the slide, and never beside it', () => {
		expect(stage.pointIn(r, 500, 275)).toEqual([0.5, 0.5]);
		expect(stage.pointIn(r, 0, 9999)).toEqual([0, 1]);
		expect(stage.pointIn({ ...r, width: 0, height: 0 }, 100, 50)).toEqual([0, 0]);
	});
	test('through the magnifier', () => {
		expect(stage.through(null, [0.3, 0.4])).toEqual([0.3, 0.4]);
		expect(stage.through({ x: 0.2, y: 0.4, size: 0.5 }, [1, 0.5])).toEqual([0.7, 0.65]);
	});
	test('a frame has the shape of the slide and stays on it, whichever way it is dragged', () => {
		expect(stage.frameOf([0.1, 0.2], [0.5, 0.3])).toEqual({ x: 0.1, y: 0.2, size: 0.4 });
		expect(stage.frameOf([0.5, 0.5], [0.2, 0.4])).toEqual({ x: 0.2, y: 0.2, size: 0.3 });
		expect(stage.frameOf([0.1, 0.7], [0.9, 0.8])).toEqual({ x: 0.1, y: 0.7, size: 0.3 });
		expect(stage.frameOf([0.5, 0.5], [0.52, 0.51])).toBeNull();
		expect(stage.frameOf([1, 1], [1, 1])).toBeNull();
	});
	test('a frame is moved as far as the slide goes', () => {
		const f = { x: 0.1, y: 0.2, size: 0.4 };
		expect(stage.moveFrame(f, 0.2, 0.1)).toEqual({ x: 0.3, y: 0.3, size: 0.4 });
		expect(stage.moveFrame(f, 5, -5)).toEqual({ x: 0.6, y: 0, size: 0.4 });
		expect(stage.inFrame(f, [0.5, 0.6])).toBe(true);
		expect(stage.inFrame(f, [0.51, 0.6])).toBe(false);
	});
	test('a line', () => {
		expect(stage.pathOf([])).toBe('');
		expect(stage.pathOf([[0.5, 0.25]])).toBe('M500 250L500 250');
		const p = stage.pathOf([
			[0, 0],
			[0.1, 0.1],
			[0.2, 0]
		]);
		expect(p).toBe('M0 0Q100 100 150 50L200 0');
	});
});

describe('messages', () => {
	const show = {
		is: 'show',
		deck: 1,
		page: 3,
		black: false,
		pointer: [0.5, 0.5],
		frame: { x: 0, y: 0, size: 0.5 },
		mouse: 'pen'
	};
	const strokes = { is: 'strokes', strokes: [{ colour: 'red', points: [[0, 1]] }] };
	test('those of the presenter', () => {
		const page = { is: 'page', deck: 0, page: 0, width: 400, height: 225, svg: '<svg/>' };
		const more = { is: 'more', points: [[0.1, 0.2]] };
		const ended = { ...show, page: null, pointer: null, frame: null, mouse: null };
		for (const m of [show, ended, page, strokes, more, { is: 'there' }, { is: 'end' }])
			expect(stage.fromPresenter(structuredClone(m))).toEqual(m as never);
	});
	test('those of the slides', () => {
		for (const m of [
			{ is: 'here', deck: null, full: false },
			{ is: 'action', action: 'forward' },
			{ is: 'action', action: { digit: '7' } },
			{ is: 'mouse', what: 'down', at: [0, 1] },
			{ is: 'closed' }
		])
			expect(stage.fromStage(m)).toEqual(m as never);
	});
	test('anything else is passed over', () => {
		for (const m of [
			null,
			'there',
			{},
			{ ...show, pointer: [0.5, 2] },
			{ ...show, frame: { x: 0, y: 0, size: 0 } },
			{ ...show, mouse: 'axe' },
			{ is: 'strokes', strokes: [{ colour: 'url(x)', points: [] }] },
			{ is: 'more', points: [[NaN, 0]] }
		])
			expect(stage.fromPresenter(m)).toBeNull();
		for (const m of [null, { is: 'here' }, { is: 'action', action: { digit: '12' } }, show])
			expect(stage.fromStage(m)).toBeNull();
	});
	test('a name for each talk', () => {
		expect(stage.isName(stage.newName())).toBe(true);
		expect(stage.isName('')).toBe(false);
	});
});
