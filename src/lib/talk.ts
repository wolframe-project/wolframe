// Going through the slides of a talk, and what the keys do. The same in both windows: a clicker sends
// its keys to whichever has the focus.
import type { Slide } from './core/types.ts';

export type Spot = { slide: number; step: number };

export const first = (all: Slide[]): Spot => ({
	slide: Math.max(
		0,
		all.findIndex((s) => !s.hidden)
	),
	step: 0
});
export const last = (all: Slide[]): Spot => {
	const slide = Math.max(
		0,
		all.findLastIndex((s) => !s.hidden)
	);
	return { slide, step: Math.max(0, (all[slide]?.steps.length ?? 1) - 1) };
};
const beside = (all: Slide[], from: number, by: 1 | -1) => {
	for (let i = from + by; all[i]; i += by) if (!all[i].hidden) return i;
	return -1;
};
/** The next step; at the end the same one. Hidden slides are passed over, but one can go on from one. */
export function forward(all: Slide[], at: Spot): Spot {
	if (at.step + 1 < (all[at.slide]?.steps.length ?? 0)) return { ...at, step: at.step + 1 };
	const slide = beside(all, at.slide, 1);
	return slide < 0 ? at : { slide, step: 0 };
}
export function back(all: Slide[], at: Spot): Spot {
	if (at.step > 0) return { ...at, step: at.step - 1 };
	const slide = beside(all, at.slide, -1);
	return slide < 0 ? at : { slide, step: all[slide].steps.length - 1 };
}
export function nextSlide(all: Slide[], at: Spot): Spot {
	const slide = beside(all, at.slide, 1);
	return slide < 0 ? at : { slide, step: 0 };
}
export function previousSlide(all: Slide[], at: Spot): Spot {
	const slide = beside(all, at.slide, -1);
	return slide < 0 ? { ...at, step: 0 } : { slide, step: 0 };
}
export const pageAt = (all: Slide[], at: Spot): number | null =>
	all[at.slide]?.steps[at.step]?.page ?? null;
/** Where a page is. */
export function spotOf(all: Slide[], page: number): Spot | null {
	for (const [slide, s] of all.entries()) {
		const step = s.steps.findIndex((p) => p.page === page);
		if (step >= 0) return { slide, step };
	}
	return null;
}

export type Tool = 'pointer' | 'pen' | 'magnifier';
export type Action =
	| 'forward'
	| 'back'
	| 'next'
	| 'previous'
	| 'first'
	| 'last'
	| 'overview'
	| 'black'
	| Tool
	| 'undo'
	| 'wipe'
	| 'start'
	| 'pause'
	| 'reset'
	| 'full'
	| 'escape'
	| 'enter'
	| 'erase'
	| { digit: string }
	/** Not for us, but the browser mustn't have it either. */
	| 'nothing';

type Key = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey' | 'repeat'>;
const HELD: Record<string, Action> = {
	ArrowRight: 'forward',
	ArrowDown: 'forward',
	' ': 'forward',
	PageDown: 'forward',
	ArrowLeft: 'back',
	ArrowUp: 'back',
	PageUp: 'back'
};
const ONCE: Record<string, Action> = {
	Home: 'first',
	End: 'last',
	o: 'overview',
	b: 'black',
	'.': 'black',
	l: 'pointer',
	d: 'pen',
	m: 'magnifier',
	e: 'wipe',
	s: 'start',
	p: 'pause',
	r: 'reset',
	f: 'full',
	Escape: 'escape',
	Enter: 'enter',
	Backspace: 'erase',
	// some clickers have a button for it, and reloading isn't what they mean
	F5: 'nothing'
};
export function actionOf(e: Key): Action | null {
	if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'z')
		return 'undo';
	if (e.ctrlKey || e.metaKey || e.altKey) return null;
	const held = HELD[e.key];
	if (held && e.shiftKey && e.key.startsWith('Arrow'))
		return held === 'forward' ? 'next' : 'previous';
	if (held) return e.shiftKey && e.key === ' ' ? 'back' : held;
	if (/^[0-9]$/.test(e.key)) return e.repeat ? 'nothing' : { digit: e.key };
	const once = ONCE[e.key.length === 1 ? e.key.toLowerCase() : e.key];
	// (kept down, it would go on and off)
	return once ? (e.repeat ? 'nothing' : once) : null;
}
