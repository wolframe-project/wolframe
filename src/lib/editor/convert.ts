// What was copied elsewhere, as Typst.

export type Cell = { text: string; head?: boolean; colspan?: number; rowspan?: number };

/** Text that reads the same in Typst. */
export const escape = (text: string) =>
	text
		.replace(/[\\*_`$#@<>~[\]]/g, '\\$&')
		.replace(/\/(?=[/*])/g, '\\/')
		// Typst makes dashes and an ellipsis of these
		.replace(/--+/g, (s) => '\\-'.repeat(s.length))
		.replace(/\.{3}/g, '\\...')
		// what would start a heading or a list
		.replace(/^(\s*)([-+/]|=+)(?=\s)/gm, '$1\\$2')
		.replace(/^(\s*\d+)\.(?=\s)/gm, '$1\\.');

/** `#table(…)` without the `#`; with a caption a figure around it. */
export function table(all: Cell[][], caption = ''): string {
	/** Columns that are taken by cells from above. */
	const taken: number[] = all.map(() => 0);
	const rows = all.map((row, y) =>
		row.map((c) => {
			const colspan = c.colspan ?? 1;
			// 0 = to the end, and never further
			const rowspan = Math.min(c.rowspan || Infinity, c.rowspan === undefined ? 1 : all.length - y);
			for (let i = 1; i < rowspan; i++) taken[y + i] += colspan;
			return { ...c, colspan, rowspan };
		})
	);
	const widths = rows.map((row, y) => row.reduce((n, c) => n + c.colspan, taken[y]));
	const columns = Math.max(1, ...widths);
	const inside = (text: string) => `[${escape(text.trim().replace(/\s+/g, ' '))}]`;
	const cell = (c: (typeof rows)[0][0]) => {
		const spans = (['colspan', 'rowspan'] as const)
			.filter((s) => c[s] > 1)
			.map((s) => `${s}: ${c[s]}`);
		return (spans.length ? `table.cell(${spans.join(', ')})` : '') + inside(c.text);
	};
	const head =
		rows.length > 1 && !!rows[0].length && rows[0].every((c) => c.head && c.rowspan === 1);
	const lines = rows.flatMap((row, y) => {
		if (!widths[y]) return [];
		// a short row would be filled with cells of the next one
		const cells = [...row.map(cell), ...Array(columns - widths[y]).fill('[]')].join(', ');
		return !cells ? [] : head && !y ? `  table.header(${cells}),` : `  ${cells},`;
	});
	const made = `table(\n  columns: ${columns},\n${lines.join('\n')}\n)`;
	if (!caption.trim()) return made;
	return `figure(\n  caption: ${inside(caption)},\n  ${made.replace(/\n/g, '\n  ')},\n)`;
}

/** The cells, if a table is all that was copied. */
export function cells(html: string): { rows: Cell[][]; caption: string } | null {
	if (!/<table/i.test(html)) return null;
	// (nothing in there is run or loaded)
	const body = new DOMParser().parseFromString(html, 'text/html').body;
	const all = body.querySelectorAll('table');
	const bare = (s: string | null) => (s ?? '').replace(/\s/g, '');
	body.querySelectorAll('style, script').forEach((s) => s.remove());
	if (all.length !== 1 || bare(all[0].textContent) !== bare(body.textContent)) return null;
	// lines of their own stay words of their own
	all[0].querySelectorAll('br, p, div, li, h1, h2, h3, h4, h5, h6').forEach((e) => {
		e.before(' ');
		e.after(' ');
	});
	const rows = [...all[0].rows].map((r) =>
		[...r.cells].map((c) => ({
			text: c.textContent ?? '',
			head: c.tagName === 'TH',
			colspan: Math.min(c.colSpan, 1000),
			rowspan: c.rowSpan
		}))
	);
	// one cell of a spreadsheet is just its text
	if (rows.reduce((n, r) => n + r.length, 0) < 2) return null;
	return { rows, caption: all[0].caption?.textContent ?? '' };
}

/** What was copied, as the cells of a table: from a website or a spreadsheet. One alone is just
 *  text. */
export function copied(html: string, text: string): string[][] | null {
	const inside = (s: string) => escape(s.trim().replace(/\s+/g, ' '));
	const found = cells(html);
	if (found) {
		const out: string[][] = found.rows.map(() => []);
		found.rows.forEach((row, y) => {
			for (const c of row) {
				let x = 0;
				while (out[y][x] !== undefined) x++;
				// (merged ones: the text is in the first)
				const rows = Math.min(c.rowspan || Infinity, out.length - y);
				for (let j = 0; j < rows; j++)
					for (let i = 0; i < (c.colspan ?? 1); i++) out[y + j][x + i] = '';
				out[y][x] = inside(c.text);
			}
		});
		return filled(out);
	}
	if (!text.includes('\t')) return null;
	const lines = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
	return filled(lines.map((l) => l.split('\t').map(inside)));
}
const filled = (rows: string[][]) => {
	const columns = Math.max(...rows.map((r) => r.length));
	return rows.map((r) => Array.from({ length: columns }, (_, x) => r[x] ?? ''));
};
/** An empty table, without the `#`. */
export function emptyTable(columns: number, rows: number, header: boolean): string {
	const row = Array(columns).fill('[]').join(', ');
	const lines = Array.from({ length: rows }, (_, y) =>
		header && !y ? `  table.header(${row}),` : `  ${row},`
	);
	return `table(\n  columns: ${columns},\n${lines.join('\n')}\n)`;
}
