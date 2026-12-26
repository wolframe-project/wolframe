// Colours as Typst writes them, and as they are chosen.

/** In the order they are shown. */
export const NAMES: Record<string, string> = {
	black: '#000000',
	gray: '#aaaaaa',
	silver: '#dddddd',
	white: '#ffffff',
	navy: '#001f3f',
	blue: '#0074d9',
	aqua: '#7fdbff',
	teal: '#39cccc',
	eastern: '#239dad',
	purple: '#b10dc9',
	fuchsia: '#f012be',
	maroon: '#85144b',
	red: '#ff4136',
	orange: '#ff851b',
	yellow: '#ffdc00',
	olive: '#3d9970',
	green: '#2ecc40',
	lime: '#01ff70'
};

/** 0 to 255, and the opacity from 0 to 1. */
export type Rgb = { r: number; g: number; b: number; a: number };
/** 0 to 360, then 0 to 1. */
export type Hsv = { h: number; s: number; v: number; a: number };

/** "#1e6fd9", "1E6FD9", "#16d", also with the opacity at the end. */
export function parse(text: string): Rgb | null {
	let s = /^\s*#?([\da-f]+)\s*$/i.exec(text)?.[1] ?? '';
	if (s.length === 3 || s.length === 4) s = [...s].map((c) => c + c).join('');
	if (s.length !== 6 && s.length !== 8) return null;
	const at = (i: number) => parseInt(s.slice(i, i + 2), 16);
	return { r: at(0), g: at(2), b: at(4), a: s.length === 8 ? at(6) / 255 : 1 };
}
export const hex = ({ r, g, b, a }: Rgb) =>
	'#' +
	[r, g, b, ...(a < 1 ? [a * 255] : [])]
		.map((n) => Math.round(n).toString(16).padStart(2, '0'))
		.join('');

/** A grey has no hue, and black no saturation: they keep what they were. */
export function toHsv({ r, g, b, a }: Rgb, was?: Hsv): Hsv {
	const max = Math.max(r, g, b);
	const d = max - Math.min(r, g, b);
	const h = !d
		? (was?.h ?? 0)
		: max === r
			? ((g - b) / d + 6) % 6
			: max === g
				? (b - r) / d + 2
				: (r - g) / d + 4;
	return { h: d ? h * 60 : h, s: max ? d / max : (was?.s ?? 0), v: max / 255, a };
}
export function toRgb({ h, s, v, a }: Hsv): Rgb {
	const f = (n: number) => {
		const k = (n + h / 60) % 6;
		return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
	};
	return { r: f(5), g: f(3), b: f(1), a };
}

/** How it is written in the text; `free`: the names that mean Typst's colours there. */
export function written(colour: string, free: Iterable<string>): string {
	for (const name of free) if (NAMES[name] === colour) return name;
	return `rgb("${colour}")`;
}
