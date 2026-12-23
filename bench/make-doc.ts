// Documents to measure with: a thesis of 60+ pages and a slide deck.
const WORDS =
	'the of a in to we is that for on with as by this are be from at which model data result method each value time system one can set order case given large small number function process state graph node measure error bound proof every local global change signal'.split(' ');

function random(seed: number) {
	return () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
}

export function thesis(): Record<string, string> {
	const r = random(7);
	const pick = () => WORDS[Math.floor(r() * WORDS.length)];
	const sentence = () => {
		const s = Array.from({ length: 8 + Math.floor(r() * 14) }, pick).join(' ');
		return s[0].toUpperCase() + s.slice(1) + '.';
	};
	const para = (n = 5) => Array.from({ length: n }, sentence).join(' ');
	const CH = 6;
	const files: Record<string, string> = {
		'/main.typ': `#set page(numbering: "1")
#set text(lang: "en", size: 11pt)
#set par(justify: true)
#set heading(numbering: "1.1")
#set math.equation(numbering: "(1)")
#align(center)[#text(20pt)[*On Measuring*]]
#outline()
#outline(target: figure, title: [Figures])
${Array.from({ length: CH }, (_, i) => `#include "ch${i + 1}.typ"`).join('\n')}
#bibliography("refs.bib")
`,
		'/plot.svg': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 120">${Array.from(
			{ length: 40 },
			(_, i) => `<circle cx="${i * 7 + 10}" cy="${60 + 40 * Math.sin(i / 4)}" r="3"/>`
		).join('')}</svg>`,
		'/refs.bib': Array.from(
			{ length: 60 },
			(_, i) =>
				`@article{ref${i}, author = {Doe, Jane and Roe, Richard}, title = {${sentence()}}, journal = {Journal of ${pick()}}, year = {${1960 + i}}, volume = {${i + 1}}}`
		).join('\n')
	};
	for (let c = 1; c <= CH; c++) {
		let t = `#pagebreak()\n= Chapter ${c} <ch${c}>\n\n`;
		for (let s = 1; s <= 5; s++) {
			t += `== Section ${c}.${s} <s${c}-${s}>\n\n${para(6)} See @ref${(c * 7 + s) % 60} and @ch${(c % CH) + 1}.\n\n`;
			t += `${para(4)} With $x_${s} in RR^n$ and $sum_(i=1)^n a_i <= sqrt(b)$ it holds.\n\n`;
			t += `$ integral_0^infinity e^(-x^2) dif x = sqrt(pi) / ${s + 1} $ <eq${c}-${s}>\n\n`;
			if (c === 3 && s === 3) t += `Here we write: TYPEHERE and go on. ${para(3)}\n\n`;
			t += `${para(6)} As @eq${c}-${s} shows, *${pick()}* and _${pick()}_ differ.\n\n`;
			t += `#figure(image("plot.svg", width: 70%), caption: [${sentence()}]) <f${c}-${s}>\n\n`;
			t += `=== Details\n\n${para(7)} Compare @f${c}-${s}.\n\n`;
			t += `#figure(table(columns: 4, [*a*], [*b*], [*c*], [*d*], ${Array.from({ length: 24 }, () => `[${Math.floor(r() * 1000)}]`).join(', ')}), caption: [${sentence()}])\n\n`;
			t += `- ${sentence()}\n- ${sentence()}\n+ ${sentence()}\n\n${para(16)}\n\n${para(16)}\n\n`;
		}
		files[`/ch${c}.typ`] = t;
	}
	return files;
}

export function slides(): Record<string, string> {
	const r = random(3);
	const pick = () => WORDS[Math.floor(r() * WORDS.length)];
	const line = () => Array.from({ length: 7 }, pick).join(' ');
	let t = `#import "@preview/touying:0.8.1": *
#import themes.simple: *
#show: simple-theme.with(aspect-ratio: "16-9")

= Measuring

`;
	for (let i = 1; i <= 25; i++)
		t += `== Slide ${i}\n\n${i === 12 ? 'TYPEHERE\n\n' : ''}- ${line()}\n#pause\n- ${line()}\n#pause\n- $sum_(k=1)^${i} k^2$\n\n`;
	return { '/main.typ': t };
}
