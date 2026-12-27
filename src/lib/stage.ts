// What the presenter's window and the one with the slides say to each other, over a `BroadcastChannel`
// whose name is made up for each talk. Every place is a share of the slide (0 to 1), so that it is the
// same one in both, however large they are. The notes and the times are never sent.
import type { Sheet } from './drawn.ts';
import type { Action } from './talk.ts';

export type Point = [x: number, y: number];
export const COLOURS = ['red', 'blue', 'yellow'] as const;
export type Stroke = { colour: (typeof COLOURS)[number]; points: Point[] };
/** The part that fills the projector: as wide as high, or it would have another shape than the slide. */
export type Frame = { x: number; y: number; size: number };

/** What is to be seen. */
export type Show = {
	/** The slides can be taken over anew during the talk: pages belong to one state of them. */
	deck: number;
	/** null: none, the talk is over. */
	page: number | null;
	black: boolean;
	pointer: Point | null;
	frame: Frame | null;
	/** The mouse does something on the slide; otherwise a click goes on. */
	mouse: 'pointer' | 'pen' | 'magnifier' | null;
};
export type FromPresenter =
	/** Answered with `here`. */
	| { is: 'there' }
	/** An image that pages have; all of them come before the pages. */
	| { is: 'image'; deck: number; image: number; blob: Blob }
	| ({ is: 'page'; deck: number; page: number } & Sheet)
	| ({ is: 'show' } & Show)
	/** Those of the slide that is shown. */
	| { is: 'strokes'; strokes: Stroke[] }
	| { is: 'end' };
export type FromStage =
	/** `deck`: whose pages it has; null: none. Also when that or the full screen changes. */
	| { is: 'here'; deck: number | null; full: boolean }
	| { is: 'action'; action: Action }
	/** `at`: a share of what the window shows, also while that is only a part of the slide. */
	| { is: 'mouse'; what: Mouse; at: Point }
	| { is: 'closed' };
export type Mouse = 'move' | 'down' | 'up' | 'out';

const CHANNEL = 'wolframe:talk:';
export const newName = () => crypto.randomUUID();
export const isName = (name: string) => /^[0-9a-f-]{36}$/.test(name);
export const channel = (name: string) => new BroadcastChannel(CHANNEL + name);

// ---- places ----

const between = (n: number, least: number, most: number) => Math.min(most, Math.max(least, n));
const round = (n: number) => Math.round(n * 1e4) / 1e4;
/** Where the mouse is on something that is on the screen; beside it, the nearest place. */
export const pointIn = (
	r: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
	x: number,
	y: number
): Point => [
	round(between((x - r.left) / (r.width || 1), 0, 1)),
	round(between((y - r.top) / (r.height || 1), 0, 1))
];
/** While part of the slide fills the window: which place of the slide is meant. */
export const through = (f: Frame | null, [x, y]: Point): Point =>
	f ? [round(f.x + x * f.size), round(f.y + y * f.size)] : [x, y];

/** Closer ones make no difference to the eye. */
const NEAR = 0.0015;
export const farEnough = (a: Point | undefined, b: Point) =>
	!a || Math.hypot(a[0] - b[0], a[1] - b[1]) >= NEAR;
/** For the `d` of a path, in thousandths of the slide's width and height: a dot is a line to itself,
 *  between the points it is round. */
export function pathOf(points: Point[]): string {
	const p = points.map(([x, y]) => [Math.round(x * 1e4) / 10, Math.round(y * 1e4) / 10]);
	if (!p.length) return '';
	let d = `M${p[0].join(' ')}`;
	if (p.length < 3) return `${d}L${p.at(-1)!.join(' ')}`;
	const half = (a: number[], b: number[]) => a.map((n, i) => Math.round((n + b[i]) * 5) / 10);
	for (let i = 1; i < p.length - 1; i++)
		d += `Q${p[i].join(' ')} ${half(p[i], p[i + 1]).join(' ')}`;
	return `${d}L${p.at(-1)!.join(' ')}`;
}

/** Smaller ones are a click, not a frame. */
export const SMALLEST = 0.08;
/** The frame that is dragged from one corner to the mouse. It stays on the slide. Null: too small. */
export function frameOf([ax, ay]: Point, [bx, by]: Point): Frame | null {
	const [right, down] = [bx >= ax, by >= ay];
	const room = Math.min(right ? 1 - ax : ax, down ? 1 - ay : ay);
	const size = Math.min(room, Math.max(Math.abs(bx - ax), Math.abs(by - ay)));
	if (size < SMALLEST) return null;
	return { x: round(right ? ax : ax - size), y: round(down ? ay : ay - size), size: round(size) };
}
export const inFrame = (f: Frame, [x, y]: Point) =>
	x >= f.x && x <= f.x + f.size && y >= f.y && y <= f.y + f.size;
/** Moved, as far as the slide goes. */
export const moveFrame = (f: Frame, dx: number, dy: number): Frame => ({
	...f,
	x: round(between(f.x + dx, 0, 1 - f.size)),
	y: round(between(f.y + dy, 0, 1 - f.size))
});

// ---- checked on arrival ----

// Both windows are ours, but a tab can be older than the other one, from before an update.

const share = (n: unknown): n is number => typeof n === 'number' && n >= 0 && n <= 1;
const isPoint = (p: unknown): p is Point =>
	Array.isArray(p) && p.length === 2 && share(p[0]) && share(p[1]);
const isFrame = (f: Partial<Frame> | null) =>
	f === null || (typeof f === 'object' && share(f.x) && share(f.y) && share(f.size) && f.size > 0);
const count = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
export const isStroke = (s: Partial<Stroke> | null): s is Stroke =>
	!!s && COLOURS.includes(s.colour!) && Array.isArray(s.points) && s.points.every(isPoint);
const TOOLS: unknown[] = ['pointer', 'pen', 'magnifier', null];
const MICE: unknown[] = ['move', 'down', 'up', 'out'];

export function fromPresenter(data: unknown): FromPresenter | null {
	const m = data as FromPresenter | null;
	const good = () => {
		switch (m?.is) {
			case 'there':
			case 'end':
				return true;
			case 'image':
				return count(m.deck) && count(m.image) && m.blob instanceof Blob;
			case 'page':
				return (
					count(m.deck) && count(m.page) && m.width > 0 && m.height > 0 && typeof m.svg === 'string'
				);
			case 'show':
				return (
					count(m.deck) &&
					(m.page === null || count(m.page)) &&
					typeof m.black === 'boolean' &&
					(m.pointer === null || isPoint(m.pointer)) &&
					isFrame(m.frame) &&
					TOOLS.includes(m.mouse)
				);
			case 'strokes':
				return Array.isArray(m.strokes) && m.strokes.every(isStroke);
		}
		return false;
	};
	return good() ? m : null;
}
export function fromStage(data: unknown): FromStage | null {
	const m = data as FromStage | null;
	const good = () => {
		switch (m?.is) {
			case 'closed':
				return true;
			case 'here':
				return (m.deck === null || count(m.deck)) && typeof m.full === 'boolean';
			case 'action':
				return (
					typeof m.action === 'string' ||
					/^[0-9]$/.test((m.action as { digit?: string })?.digit ?? '')
				);
			case 'mouse':
				return MICE.includes(m.what) && isPoint(m.at);
		}
		return false;
	};
	return good() ? m : null;
}
