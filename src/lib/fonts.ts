/** Typst's own fonts (typst-assets v0.15.1), without the Foxit ones, which only its PDF reader
 *  uses. Served at /fonts/. */
export const FONTS = [
	...['', '-Bold', '-BoldOblique', '-Oblique'].map((s) => `DejaVuSansMono${s}.ttf`),
	...['Bold', 'BoldItalic', 'Italic', 'Regular', 'Semibold', 'SemiboldItalic'].map(
		(s) => `LibertinusSerif-${s}.otf`
	),
	...['Bold', 'BoldItalic', 'Italic', 'Regular'].map((s) => `NewCM10-${s}.otf`),
	...['Bold', 'Book', 'Regular'].map((s) => `NewCMMath-${s}.otf`)
];
