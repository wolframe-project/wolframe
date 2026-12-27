// The mouse (or a pen) on a slide, as `stage.ts` passes it on.
import { pointIn, type Mouse, type Point } from './stage.ts';

/** `{@attach mouseOn((what, at) => …)}` */
export const mouseOn = (say: (what: Mouse, at: Point) => void) => (el: HTMLElement) => {
	const tell = (what: Mouse, e: PointerEvent) =>
		say(what, pointIn(el.getBoundingClientRect(), e.clientX, e.clientY));
	const down = (e: PointerEvent) => {
		if (e.button) return;
		// a line goes on when the mouse leaves the slide, and ends when it is let go somewhere else
		el.setPointerCapture(e.pointerId);
		tell('down', e);
	};
	const stop = new AbortController();
	const on = <K extends keyof HTMLElementEventMap>(k: K, f: (e: HTMLElementEventMap[K]) => void) =>
		el.addEventListener(k, f, { signal: stop.signal });
	on('pointerdown', down);
	on('pointermove', (e) => tell('move', e));
	on('pointerup', (e) => !e.button && tell('up', e));
	on('pointercancel', (e) => tell('up', e));
	on('pointerleave', (e) => tell('out', e));
	// the focus stays where it is, and nothing is dragged away
	on('mousedown', (e) => e.preventDefault());
	return () => stop.abort();
};
