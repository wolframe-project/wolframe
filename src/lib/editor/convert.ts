// What was copied elsewhere, as Typst.

export type Cell = { text: string; head?: boolean; colspan?: number; rowspan?: number };

/** Text that reads the same in Typst. */
export const escape = (text: string) =>
	text
		.replace(/[\\*_`$#@<>~[\]]/g, '\\$&')
		.replace(/\/(?=[/*])/g, '\\/')
		// what would start a heading or a list
		.replace(/^(\s*)([-+/]|=+)(?=\s)/gm, '$1\\$2')
		.replace(/^(\s*\d+)\.(?=\s)/gm, '$1\\.');

/** `#table(…)` without the `#`. */
export function table(rows: Cell[][]): string {
	// the widest row, with what reaches into it from above
	const down: number[] = [];
	let columns = 1;
	rows.forEach((row, y) => {
		const width = row.reduce((n, c) => n + (c.colspan ?? 1), 0);
		columns = Math.max(columns, width + (down[y] ?? 0));
		for (const c of row)
			for (let i = 1; i < (c.rowspan ?? 1); i++)
				down[y + i] = (down[y + i] ?? 0) + (c.colspan ?? 1);
	});
	const cell = (c: Cell) => {
		const text = `[${escape(c.text.trim().replace(/\s+/g, ' '))}]`;
		const spans = (['colspan', 'rowspan'] as const)
			.filter((s) => (c[s] ?? 1) > 1)
			.map((s) => `${s}: ${c[s]}`);
		return spans.length ? `table.cell(${spans.join(', ')})${text}` : text;
	};
	const line = (row: Cell[]) => row.map(cell).join(', ');
	const head = rows.length > 1 && !!rows[0].length && rows[0].every((c) => c.head);
	const lines = rows
		.filter((r) => r.length)
		.map((r, i) => (head && !i ? `  table.header(${line(r)}),` : `  ${line(r)},`));
	return `table(\n  columns: ${columns},\n${lines.join('\n')}\n)`;
}

/** The cells, if a table is all that was copied. */
export function cells(html: string): Cell[][] | null {
	if (!/<table/i.test(html)) return null;
	// (nothing in there is run or loaded)
	const body = new DOMParser().parseFromString(html, 'text/html').body;
	const all = body.querySelectorAll('table');
	const bare = (s: string | null) => (s ?? '').replace(/\s/g, '');
	body.querySelectorAll('style').forEach((s) => s.remove());
	if (all.length !== 1 || bare(all[0].textContent) !== bare(body.textContent)) return null;
	const rows = [...all[0].rows].map((r) =>
		[...r.cells].map((c) => ({
			text: c.textContent ?? '',
			head: c.tagName === 'TH',
			colspan: Math.min(c.colSpan, 1000),
			rowspan: Math.min(Math.max(1, c.rowSpan), 1000)
		}))
	);
	// one cell of a spreadsheet is just its text
	return rows.reduce((n, r) => n + r.length, 0) > 1 ? rows : null;
}
