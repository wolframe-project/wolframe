// What the two windows of a talk say to each other, and the places on a slide.
import { describe, expect, test } from 'bun:test';
import { EditorState } from '@codemirror/state';
import * as Y from 'yjs';
import { taker } from '../src/lib/drawn.ts';
import { addText } from '../src/lib/project.ts';
import { other } from '../src/lib/screens.ts';
import { isTouying, newNote } from '../src/lib/speak.ts';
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
		const page = {
			is: 'page',
			deck: 0,
			page: 0,
			width: 400,
			height: 225,
			svg: '<svg/>'
		};
		const image = { is: 'image', deck: 0, image: 2, blob: new Blob(['x']) };
		const ended = { ...show, page: null, pointer: null, frame: null, mouse: null };
		for (const m of [show, ended, page, image, strokes, { is: 'there' }, { is: 'end' }])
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
			{ is: 'image', deck: 0, image: 0, blob: 'x' },
			{ is: 'strokes', strokes: [{ colour: 'url(x)', points: [] }] },
			{ is: 'strokes', strokes: [{ colour: 'red', points: [[NaN, 0]] }] }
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

describe('a new note', () => {
	const add = (doc: string, at: number, touying: boolean, code = false) => {
		const state = EditorState.create({ doc, selection: { anchor: at } });
		const { edit, at: to } = newNote(state, touying, code);
		const text = state.update({ changes: edit }).state.doc.toString();
		return `${text.slice(0, to)}|${text.slice(to)}`;
	};
	test('below the line of the cursor, as the document needs it', () => {
		expect(add('== Heat\n- one', 3, true)).toBe('== Heat\n#speaker-note[|]\n- one');
		expect(add('= A\n\nb', 4, false)).toBe('= A\n#metadata("|") <speaker-note>\nb');
		expect(add('  - one', 7, true)).toBe('  - one\n  #speaker-note[|]');
		expect(add('#slide({\n  \n})', 10, true, true)).toBe('#slide({\n  speaker-note[|]\n})');
	});
	test('Touying is recognized', () => {
		const doc = new Y.Doc();
		addText(doc, 'main.typ', '= A');
		expect(isTouying(doc)).toBe(false);
		addText(doc, 'theme.typ', '#import "@preview/touying:0.8.1": *');
		expect(isTouying(doc)).toBe(true);
	});
});

describe('the second screen', () => {
	const at = (availLeft: number, isPrimary = false) => ({
		...{ availLeft, availTop: 0, availWidth: 1920, availHeight: 1080 },
		isPrimary
	});
	test('is another one than the presenter’s, rather not the laptop’s own', () => {
		const [own, left, right] = [at(0, true), at(-1920), at(1440)];
		expect(other({ screens: [own, right], currentScreen: own })).toBe(right);
		expect(other({ screens: [own, left, right], currentScreen: right })).toBe(left);
		expect(other({ screens: [own, right], currentScreen: right })).toBe(own);
		expect(other({ screens: [own], currentScreen: own })).toBeNull();
	});
});

describe('images of the slides', () => {
	test('are taken out once for all pages', async () => {
		const { take, images } = taker();
		const [a, b] = ['QUJD', 'WFla'].map((d) => `<image xlink:href="data:image/png;base64,${d}"/>`);
		const svg = '<image href="data:image/svg+xml;base64,PHN2Zy8+"/>';
		expect(take(`<g>${a}${b}${a}</g>`)).toBe(
			'<g><image xlink:href="picture:0"/><image xlink:href="picture:1"/><image xlink:href="picture:0"/></g>'
		);
		expect(take(b + svg)).toBe('<image xlink:href="picture:1"/><image href="picture:2"/>');
		// a link isn't an image, whatever it leads to
		const link = '<a xlink:href="data:image/png;base64,A"><path/></a>';
		expect(take(link)).toBe(link);
		expect(images.map((i) => i.type)).toEqual(['image/png', 'image/png', 'image/svg+xml']);
		expect(await images[0].text()).toBe('ABC');
		expect(await images[2].text()).toBe('<svg/>');
	});
});
