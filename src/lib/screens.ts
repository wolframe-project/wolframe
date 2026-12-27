// The window with the slides, on the projector if the browser can do that: Chrome after it has asked
// once, Firefox can't. Then the window is moved by hand, and says so itself.

type Screen_ = {
	availLeft: number;
	availTop: number;
	availWidth: number;
	availHeight: number;
	isPrimary?: boolean;
};
type Details = { screens: Screen_[]; currentScreen: Screen_ };
type Chrome = Window & {
	getScreenDetails?: () => Promise<Details>;
	screen: { isExtended?: boolean };
};

/** The one beside the presenter's; the laptop's own is the last choice. */
export const other = ({ screens, currentScreen }: Details): Screen_ | null =>
	screens
		.filter((s) => s !== currentScreen)
		.sort((a, b) => Number(a.isPrimary ?? false) - Number(b.isPrimary ?? false))[0] ?? null;

/** `placed`: it is on another screen than ours. To be called from a click. */
export async function openSlides(
	url: string,
	name: string
): Promise<{ window: Window | null; placed: boolean }> {
	const w = window as Chrome;
	let to: Screen_ | null = null;
	if (w.getScreenDetails && w.screen.isExtended)
		to = other(await w.getScreenDetails().catch(() => ({ screens: [], currentScreen: null! })));
	const size = to
		? `left=${to.availLeft},top=${to.availTop},width=${to.availWidth},height=${to.availHeight},fullscreen`
		: 'width=960,height=540';
	return { window: window.open(url, name, `popup,${size}`), placed: !!to };
}

/** Gives the window the right to fill its screen, which needs a key or a click in ours (Chrome). */
export function letFill(to: Window) {
	try {
		const options = { targetOrigin: location.origin, delegate: 'fullscreen' };
		to.postMessage(FILL, options as WindowPostMessageOptions);
	} catch {
		// no key was pressed just now, or the browser doesn't know this: F in that window does it
	}
}
/** How the window is called: + the name of the channel. */
export const SLIDES = 'wolframe-slides-';
export const FILL = 'wolframe:fill';

/** The screen stays on while a talk goes on. Call the answer to let go. */
export function stayAwake(): () => void {
	let lock: WakeLockSentinel | null = null;
	let done = false;
	const ask = async () => {
		// (it is lost whenever the window can't be seen)
		if (document.hidden || done) return;
		const l = await navigator.wakeLock?.request('screen').catch(() => null);
		if (done) void l?.release();
		else lock = l ?? null;
	};
	void ask();
	document.addEventListener('visibilitychange', ask);
	return () => {
		done = true;
		document.removeEventListener('visibilitychange', ask);
		void lock?.release().catch(() => {});
	};
}
