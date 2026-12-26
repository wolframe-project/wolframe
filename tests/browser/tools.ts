// Tools in the text: tidying, fixes, colours, the table window:
// `bun tests/browser/tools.ts [firefox|chromium]`.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { run, type App } from './app-server.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

const idle = (page: Page) =>
	page.evaluate(async () => {
		const ws = (document.querySelector('[data-workspace]') as any).workspace;
		while (!ws.compiler) await new Promise((r) => setTimeout(r, 20));
		await ws.compiler.idle();
	});
async function open(page: Page, app: App, files: Record<string, string>) {
	const id = await app.doc(files);
	await page.goto(`${app.url}/d/${id}`);
	await page.waitForSelector('.cm-content');
	await idle(page);
	return id;
}
async function join(page: Page, app: App, id: string, user: string, role: string) {
	await app.as(`/api/doc/${id}/member/${user}`, {
		method: 'PUT',
		body: JSON.stringify({ role }),
		headers: { 'content-type': 'application/json' }
	});
	const other = await (await page.context().browser()!.newContext()).newPage();
	other.setDefaultTimeout(15_000);
	await other.goto(`${app.urlOf(user)}/d/${id}`);
	await other.waitForSelector('.cm-content');
	await idle(other);
	return other;
}
const text = (page: Page, path = 'main.typ') =>
	page.evaluate((path) => {
		const ws = (document.querySelector('[data-workspace]') as any).workspace;
		return ws.files.find((f: any) => f.path === path)?.text.toString() as string;
	}, path);
/** Waits until it is the text, and says what it is instead if it never is. */
async function until(page: Page, want: string, path = 'main.typ') {
	for (let i = 0; i < 100; i++) {
		if ((await text(page, path)) === want) return;
		await page.waitForTimeout(50);
	}
	equal(await text(page, path), want);
}
/** … and this somewhere in it. */
async function holds(page: Page, part: string) {
	for (let i = 0; i < 100 && !(await text(page)).includes(part); i++) await page.waitForTimeout(50);
	ok((await text(page)).includes(part), `${part}\n---\n${await text(page)}`);
}
const go = (page: Page, from: number, to = from, path = 'main.typ') =>
	page.evaluate(
		async ([path, from, to]) => {
			const ws = (document.querySelector('[data-workspace]') as any).workspace;
			ws.open = ws.files.find((f: any) => f.path === path).id;
			await new Promise((r) => setTimeout(r, 50));
			ws.view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
			ws.view.focus();
		},
		[path, from, to] as const
	);
async function command(page: Page, what: string) {
	await page.keyboard.press(`${mod}+p`);
	await page.getByRole('dialog', { name: 'Quick open' }).getByRole('combobox').fill(what);
	await page.keyboard.press('Enter');
}
/** Where a piece of the source is on the screen. */
const spot = (page: Page, what: string) =>
	page.evaluate((what) => {
		const { view } = (document.querySelector('[data-workspace]') as any).workspace;
		const c = view.coordsAtPos(view.state.doc.toString().indexOf(what) + 1);
		return { x: c.left + 1, y: (c.top + c.bottom) / 2 };
	}, what);
async function rightClick(page: Page, what: string) {
	const { x, y } = await spot(page, what);
	await page.mouse.click(x, y, { button: 'right' });
}
const menu = (page: Page) => page.getByRole('menu', { name: 'What can be done here' });
const win = (page: Page) => page.getByRole('region', { name: 'Table', exact: true });
const cell = (page: Page, x: number, y: number) => win(page).locator(`[data-cell="${x},${y}"]`);
/** The field that is written in, once it is the one of this cell. */
const field = (page: Page, x: number, y: number) =>
	win(page).getByRole('textbox', { name: `Column ${x + 1}, row ${y + 1}` });
const tool = (page: Page, name: string) => win(page).getByRole('button', { name, exact: true });
async function edit(page: Page, at: string) {
	await rightClick(page, at);
	await menu(page).getByRole('menuitem', { name: 'Edit table…' }).click();
	await win(page).waitFor();
	await menu(page).waitFor({ state: 'detached' });
	await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA');
}
/** (The keys for it differ.) */
async function toEnd(page: Page) {
	await page.keyboard.press(`${mod}+a`);
	await page.keyboard.press('ArrowRight');
}
async function toStart(page: Page) {
	await page.keyboard.press(`${mod}+a`);
	await page.keyboard.press('ArrowLeft');
}
/** What stands in the window. */
const shown = (page: Page) =>
	win(page)
		.locator('[data-cell]')
		.evaluateAll((all) =>
			all.map((c) => `${(c as HTMLElement).dataset.cell} ${c.textContent!.trim()}`)
		);

const HEAT = `= Heat

#table(
  columns: (auto, 1fr),
  // kept
  table.header([*Material*], [$a$]),
  [Copper], [1.11],
  [Steel], [1.17],
)

End.
`;

await run([
	[
		'tidying: the file, a part, an error, nothing to do',
		async (page, app) => {
			const ugly = '#let a=1\n#table(columns:2,[a],[b])\n';
			await open(page, app, { 'main.typ': ugly });
			await go(page, ugly.length);
			await page.keyboard.press('Shift+Alt+F');
			const tidy = '#let a = 1\n#table(\n  columns: 2,\n  [a], [b],\n)\n';
			await until(page, tidy);
			await page.keyboard.press('Shift+Alt+F');
			await page.getByText('Already tidy').waitFor();
			equal(await text(page), tidy);
			await page.keyboard.press(`${mod}+z`);
			await until(page, ugly);
			// only what is selected
			await go(page, 0, 8);
			await page.keyboard.press('Shift+Alt+F');
			await until(page, ugly.replace('a=1', 'a = 1'));
			await go(page, 0);
			await page.keyboard.type('#let b=(1\n');
			const wrong = await text(page);
			await command(page, 'Format this');
			await page.getByText(/^Not formatted, there is an error in line \d/).waitFor();
			equal(await text(page), wrong);
			await page.getByRole('button', { name: 'Show', exact: true }).click();
		}
	],
	[
		'fixes: in the list, at the place, with the keyboard, in another file',
		async (page, app) => {
			await open(page, app, {
				'main.typ': '#block(width: 12)[A]\n$ kin $\n#note[B]\n#include "b.typ"\n',
				'b.typ': '#block(width: 5)[C]\n',
				'lib.typ': '#let note(it) = it\n'
			});
			const list = page.getByRole('region', { name: 'Problems' });
			await list.getByRole('button', { name: 'Write 12pt' }).click();
			await until(page, '#block(width: 12pt)[A]\n$ kin $\n#note[B]\n#include "b.typ"\n');
			await page.keyboard.press(`${mod}+z`);
			await until(page, '#block(width: 12)[A]\n$ kin $\n#note[B]\n#include "b.typ"\n');
			await list.getByRole('button', { name: 'Write 12pt' }).click();
			await idle(page);
			// several: a list
			await list.getByRole('button', { name: /^Fix: unknown variable: kin/ }).click();
			await page.getByRole('menuitem', { name: 'Write "kin", as text' }).click();
			await until(page, '#block(width: 12pt)[A]\n$ "kin" $\n#note[B]\n#include "b.typ"\n');
			await idle(page);
			// the pointer on it
			await page.locator('.cm-problem', { hasText: 'note' }).hover();
			const tip = page.locator('.cm-fix');
			match(await tip.innerText(), /unknown variable: note/);
			await page.waitForTimeout(100);
			await tip.getByRole('button', { name: 'Import from lib.typ' }).click();
			await page.waitForFunction(() =>
				/import "lib\.typ": note/.test(
					(document.querySelector('[data-workspace]') as any).workspace.file.text.toString()
				)
			);
			await idle(page);
			// one that is in another file, and back
			await list.getByRole('button', { name: 'Write 5pt' }).click();
			await until(page, '#block(width: 5pt)[C]\n', 'b.typ');
			await page.getByText('Fixed in b.typ').waitFor();
			await page.getByRole('button', { name: 'Undo' }).click();
			await until(page, '#block(width: 5)[C]\n', 'b.typ');
			await idle(page);
			// with the keyboard
			await go(page, 14, 14, 'b.typ');
			await page.waitForSelector('.cm-problem');
			await page.keyboard.press(`${mod}+.`);
			await page.locator('.cm-fix button:focus').waitFor();
			await page.keyboard.press('Enter');
			await until(page, '#block(width: 5pt)[C]\n', 'b.typ');
			await idle(page);
			equal(await list.count(), 0);
		}
	],
	[
		'colours: squares, the field, one step back, a name',
		async (page, app) => {
			const start = '#let a = rgb("#1e6fd9")\n#text(fill: red)[A]\n';
			await open(page, app, { 'main.typ': start });
			const squares = page.locator('.cm-colour');
			await squares.nth(1).waitFor();
			deepEqual(
				await squares.evaluateAll((all) =>
					all.map((s) => (s as HTMLElement).style.backgroundColor)
				),
				['rgb(30, 111, 217)', 'rgb(255, 65, 54)']
			);
			await squares.first().click();
			const box = page.getByRole('dialog', { name: 'Colour' });
			await box.getByRole('radio', { name: 'RGB' }).click();
			equal(await box.getByRole('textbox', { name: 'Red' }).inputValue(), '30');
			await box.getByRole('textbox', { name: 'Red' }).fill('255');
			await until(page, start.replace('1e6fd9', 'ff6fd9'));
			await box.getByRole('radio', { name: 'HSV' }).click();
			await box.getByRole('textbox', { name: 'Saturation' }).fill('0');
			await until(page, start.replace('rgb("#1e6fd9")', 'white'));
			await box.getByRole('textbox', { name: 'Opacity' }).fill('50');
			await until(page, start.replace('1e6fd9', 'ffffff80'));
			const area = (await box.getByRole('slider', { name: 'Saturation and value' }).boundingBox())!;
			await page.mouse.move(area.x + 20, area.y + 20);
			await page.mouse.down();
			await page.mouse.move(area.x + area.width + 30, area.y - 30, { steps: 5 });
			await page.mouse.up();
			await page.waitForFunction(() =>
				/rgb\("#[\da-f]{6}80"\)/.test(
					(document.querySelector('[data-workspace]') as any).workspace.file.text.toString()
				)
			);
			equal(await squares.count(), 2);
			await box.getByRole('button', { name: 'Back to the colour it was' }).click();
			await until(page, start);
			await box.getByRole('button', { name: 'navy' }).click();
			await until(page, start.replace('rgb("#1e6fd9")', 'navy'));
			await page.keyboard.press('Escape');
			await box.waitFor({ state: 'detached' });
			// all of it is one step
			await page.keyboard.press(`${mod}+z`);
			await until(page, start);
		}
	],
	[
		'right click: what there is, and the browser’s own menu',
		async (page, app) => {
			await open(page, app, {
				'main.typ':
					'Plain words.\n\n#table(columns: 2, [a], [b])\n\n#table(columns: 2, ..range(4).map(i => [#i]))\n'
			});
			const own = (what: string, keys: string[] = []) =>
				page.evaluate(
					([what, shift]) => {
						const { view } = (document.querySelector('[data-workspace]') as any).workspace;
						const c = view.coordsAtPos(view.state.doc.toString().indexOf(what) + 1);
						const e = new MouseEvent('contextmenu', {
							bubbles: true,
							cancelable: true,
							button: 2,
							clientX: c.left + 1,
							clientY: (c.top + c.bottom) / 2,
							shiftKey: !!shift
						});
						view.contentDOM.dispatchEvent(e);
						return e.defaultPrevented;
					},
					[what, keys.length] as const
				);
			equal(await own('Plain'), false);
			equal(await own('[a]', ['Shift']), false);
			await rightClick(page, 'range');
			const off = menu(page).getByRole('menuitem', { name: /Edit table/ });
			match(await off.innerText(), /Its cells are made by code/);
			equal(await off.getAttribute('aria-disabled'), 'true');
			await page.keyboard.press('Escape');
			await menu(page).waitFor({ state: 'detached' });
			await edit(page, '[a]');
			await field(page, 0, 0).waitFor();
		}
	],
	[
		'table: writing, going around, undo',
		async (page, app) => {
			await open(page, app, { 'main.typ': HEAT });
			await edit(page, 'Copper');
			deepEqual(await shown(page), [
				'0,0 *Material*',
				'1,0 $a$',
				'0,1 Copper',
				'1,1 1.11',
				'0,2 Steel',
				'1,2 1.17'
			]);
			await toEnd(page);
			await page.keyboard.type(' or so');
			await until(page, HEAT.replace('Copper', 'Copper or so'));
			// a space at the end isn't lost while writing
			await page.keyboard.type(' ');
			await page.waitForTimeout(200);
			equal(await field(page, 0, 1).inputValue(), 'Copper or so ');
			await page.keyboard.press('Tab');
			await field(page, 1, 1).waitFor();
			await page.keyboard.type('9');
			await page.keyboard.press('Enter');
			await field(page, 1, 2).waitFor();
			await page.keyboard.press('ArrowUp');
			await field(page, 1, 1).waitFor();
			await page.keyboard.press('ArrowRight');
			await toStart(page);
			await page.keyboard.press('ArrowLeft');
			await field(page, 0, 1).waitFor();
			await until(page, HEAT.replace('Copper', 'Copper or so').replace('1.11', '1.119'));
			// the last cell makes a new row
			await cell(page, 1, 2).click();
			await page.keyboard.press('Tab');
			await field(page, 0, 3).waitFor();
			await page.keyboard.type('Glass');
			const more = HEAT.replace('Copper', 'Copper or so')
				.replace('1.11', '1.119')
				.replace('[1.17],', '[1.17],\n  [Glass], [],');
			await until(page, more);
			for (let i = 0; i < 4 && (await text(page)) !== HEAT; i++) {
				await page.keyboard.press(`${mod}+z`);
				await page.waitForTimeout(150);
			}
			await until(page, HEAT);
			await page.keyboard.press('Escape');
			await win(page).waitFor({ state: 'detached' });
			equal(await page.evaluate(() => !!document.activeElement?.closest('.cm-editor')), true);
			await idle(page);
			equal(await page.getByRole('region', { name: 'Problems' }).count(), 0);
		}
	],
	[
		'table: several cells, merged and split, header, alignment, rows and columns',
		async (page, app) => {
			await open(page, app, { 'main.typ': HEAT });
			await edit(page, 'Copper');
			// by dragging
			const [a, b] = [
				(await cell(page, 0, 1).boundingBox())!,
				(await cell(page, 1, 2).boundingBox())!
			];
			await page.mouse.move(a.x + 20, a.y + 10);
			await page.mouse.down();
			await page.mouse.move(b.x + 10, b.y + 10, { steps: 6 });
			await page.mouse.up();
			equal(await win(page).locator('[aria-selected=true]').count(), 4);
			// what is copied is Typst
			await tool(page, 'Right').click();
			await until(page, HEAT.replace('(auto, 1fr),', '(auto, 1fr),\n  align: right,'));
			await page.keyboard.press(`${mod}+z`);
			await until(page, HEAT);
			await page.keyboard.press('Escape');
			await field(page, 0, 1).press('Shift+ArrowDown');
			equal(await win(page).locator('[aria-selected=true]').count(), 2);
			await tool(page, 'Merge').click();
			await field(page, 0, 1).waitFor();
			match(await text(page), /table\.cell\(rowspan: 2\)\[Copper Steel\]/);
			await tool(page, 'Split').click();
			await cell(page, 0, 2).waitFor();
			equal((await shown(page)).length, 6);
			await tool(page, 'Header row').click();
			await page.waitForFunction(
				() =>
					!(document.querySelector('[data-workspace]') as any).workspace.file.text
						.toString()
						.includes('table.header')
			);
			ok((await text(page)).includes('// kept'));

			const head = (name: string) => win(page).getByRole('button', { name, exact: true });
			await head('Column 1').click();
			const column = page.getByRole('dialog', { name: 'Column 1' });
			await column.getByRole('radio', { name: 'Fixed' }).click();
			await column.getByRole('textbox', { name: 'Width' }).fill('4cm');
			await column.getByRole('textbox', { name: 'Width' }).press('Enter');
			await page.waitForFunction(() =>
				(document.querySelector('[data-workspace]') as any).workspace.file.text
					.toString()
					.includes('columns: (4cm, 1fr)')
			);
			await column.getByRole('textbox', { name: 'Width' }).fill('4c');
			await column.getByRole('textbox', { name: 'Width' }).press('Enter');
			await column.getByText('That isn’t a width').waitFor();
			await column.getByRole('button', { name: 'Insert right' }).click();
			await cell(page, 2, 0).waitFor();
			match(await text(page), /columns: \(4cm, 4cm, 1fr\)/);
			await head('Row 1').click();
			await page
				.getByRole('dialog', { name: 'Row 1' })
				.getByRole('button', { name: 'Remove row' })
				.click();
			await cell(page, 0, 2).waitFor({ state: 'detached' });
			equal((await shown(page)).length, 6);
			// a column is moved
			const [from, to] = [
				(await head('Column 3').boundingBox())!,
				(await head('Column 1').boundingBox())!
			];
			await page.mouse.move(from.x + 20, from.y + 10);
			await page.mouse.down();
			await page.mouse.move(to.x + 10, to.y + 10, { steps: 6 });
			await page.mouse.up();
			await page.waitForFunction(() =>
				(document.querySelector('[data-workspace]') as any).workspace.file.text
					.toString()
					.includes('columns: (1fr, 4cm, 4cm)')
			);
			await head('Add a row').click();
			await head('Add a column').click();
			await cell(page, 3, 2).waitFor();
			await idle(page);
			equal(await page.getByRole('region', { name: 'Problems' }).count(), 0);
		}
	],
	[
		'table: a cell that isn’t complete, a long one, pasting',
		async (page, app) => {
			const long = 'A sentence that is not so short. '.repeat(20).trim();
			const start = `#table(\n  columns: 2,\n  [a], [${long}],\n  [c], [d],\n)\n`;
			await open(page, app, { 'main.typ': start });
			await edit(page, '[a]');
			await toEnd(page);
			await page.keyboard.type(' #emph[b');
			await win(page).getByText('“[” is still open').waitFor();
			// others can be written meanwhile
			await cell(page, 0, 1).click();
			await page.keyboard.type('2');
			await page.waitForFunction(() =>
				(document.querySelector('[data-workspace]') as any).workspace.file.text
					.toString()
					.includes('[c2]')
			);
			ok(!(await text(page)).includes('emph[b'));
			await cell(page, 0, 0).click();
			equal(await field(page, 0, 0).inputValue(), 'a #emph[b');
			await toEnd(page);
			await page.keyboard.type(']');
			await until(page, start.replace('[a]', '[a #emph[b]]').replace('[c]', '[c2]'));

			// a long one: four lines, and larger while it is written in
			ok((await cell(page, 1, 0).boundingBox())!.height < 95);
			await cell(page, 1, 0).click();
			await win(page).getByText('Column 2, row 1').waitFor();
			const big = (await field(page, 1, 0).boundingBox())!;
			ok(big.width > 400 && big.height > 150, JSON.stringify(big));
			await toEnd(page);
			await page.keyboard.type('X');
			await page.waitForFunction(() =>
				(document.querySelector('[data-workspace]') as any).workspace.file.text
					.toString()
					.includes('short.X]')
			);
			await win(page).getByRole('button', { name: 'Show in the source' }).click();
			await win(page).waitFor({ state: 'detached' });
			equal(
				await page.evaluate(() => {
					const { view } = (document.querySelector('[data-workspace]') as any).workspace;
					const { head } = view.state.selection.main;
					return view.state.sliceDoc(head - 2, head + 1);
				}),
				'.X]'
			);

			// from a spreadsheet: the table grows
			await edit(page, '[d]');
			await field(page, 1, 1).waitFor();
			const paste = (text: string, html = '') =>
				page.evaluate(
					([text, html]) => {
						const e = new Event('paste', { bubbles: true, cancelable: true });
						const all: Record<string, string> = { 'text/plain': text, 'text/html': html };
						Object.assign(e, {
							clipboardData: { getData: (t: string) => all[t] ?? '', files: [] }
						});
						document.activeElement!.dispatchEvent(e);
					},
					[text, html] as const
				);
			await paste('1\t2*\n3\t4\n');
			await cell(page, 2, 2).waitFor();
			deepEqual((await shown(page)).slice(3), [
				'0,1 c2',
				'1,1 1',
				'2,1 2\\*',
				'0,2 ',
				'1,2 3',
				'2,2 4'
			]);
			await cell(page, 0, 2).click();
			await paste('[*x*], [y],\n');
			await page.waitForFunction(
				() => document.querySelector('[data-cell="0,2"]')?.textContent?.trim() === '*x*'
			);
			await idle(page);
			equal(await page.getByRole('region', { name: 'Problems' }).count(), 0);
		}
	],
	[
		'a new table',
		async (page, app) => {
			await open(page, app, { 'main.typ': 'Before after' });
			await go(page, 6);
			await command(page, 'Insert a table');
			const box = page.getByRole('dialog', { name: 'Insert a table' });
			await box.getByText('4 columns, 3 rows').waitFor();
			await box.locator('button:focus').waitFor();
			await page.keyboard.press('ArrowLeft');
			await page.keyboard.press('ArrowUp');
			await box.getByText('3 columns, 2 rows').waitFor();
			await box.locator('[data-size="2x2"]').hover();
			await box.locator('[data-size="2x2"]').click();
			await field(page, 0, 0).waitFor();
			await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA');
			await page.keyboard.type('Name');
			await until(
				page,
				'Before\n#table(\n  columns: 2,\n  table.header([Name], []),\n  [], [],\n)\n after'
			);
			await win(page).getByRole('button', { name: 'Done' }).click();
			await command(page, 'Edit table');
			await win(page).waitFor();
		}
	],
	[
		'the table window with the keyboard alone',
		async (page, app) => {
			await open(page, app, { 'main.typ': '#table(\n  columns: 2,\n  [a], [b],\n)\n' });
			await edit(page, '[a]');
			await field(page, 0, 0).waitFor();
			const back = async (name: string) => {
				for (let i = 0; i < 8; i++) {
					await page.keyboard.press('Shift+Tab');
					const at = await page.evaluate(() => {
						const el = document.activeElement;
						return el?.getAttribute('aria-label') ?? el?.textContent?.trim();
					});
					if (at === name) return;
				}
				throw new Error(`Shift+Tab doesn’t get to ${name}`);
			};
			// from the first cell back to the rows and columns
			await back('Row 1');
			await back('Column 2');
			await page.keyboard.press('Enter');
			await page
				.getByRole('dialog', { name: 'Column 2' })
				.getByRole('button', { name: 'Remove column' })
				.focus();
			await page.keyboard.press('Enter');
			await until(page, '#table(\n  columns: 1,\n  [a],\n)\n');
			// a new row, and both cells merged
			await cell(page, 0, 0).waitFor();
			await win(page).getByRole('button', { name: 'Add a row' }).focus();
			await page.keyboard.press('Enter');
			await field(page, 0, 1).waitFor();
			await page.keyboard.type('new');
			await until(page, '#table(\n  columns: 1,\n  [a],\n  [new],\n)\n');
			await toStart(page);
			await page.keyboard.press('Shift+ArrowUp');
			await page.waitForFunction(
				() => document.querySelectorAll('[data-cell][aria-selected=true]').length === 2
			);
			await back('Merge');
			await page.keyboard.press('Enter');
			await holds(page, 'table.cell(rowspan: 2)[a new]');
		}
	],
	[
		'two in one table',
		async (page, app) => {
			const id = await open(page, app, { 'main.typ': HEAT });
			const ana = await join(page, app, id, 'ana', 'write');
			await edit(page, 'Steel');
			await edit(ana, 'Copper');
			await field(page, 0, 2).waitFor();
			await field(ana, 0, 1).waitFor();
			await toEnd(page);
			await toEnd(ana);
			await win(page).getByText('ana', { exact: true }).waitFor();
			await win(ana).getByText('markus', { exact: true }).waitFor();
			await Promise.all([
				field(page, 0, 2).pressSequentially(' one two three', { delay: 20 }),
				field(ana, 0, 1).pressSequentially(' four five six', { delay: 20 })
			]);
			const has = (s: string) => async (p: Page) => until(p, s);
			const both = HEAT.replace(/Copper|Steel/g, (w) =>
				w === 'Copper' ? 'Copper four five six' : 'Steel one two three'
			);
			await Promise.all([page, ana].map(has(both)));
			// a row above, while the other one writes
			await win(ana).getByRole('button', { name: 'Row 1', exact: true }).click();
			await Promise.all([
				ana
					.getByRole('dialog', { name: 'Row 1' })
					.getByRole('button', { name: 'Insert below' })
					.click(),
				page.keyboard.type(' and more', { delay: 20 })
			]);
			await field(page, 0, 3).waitFor();
			const later = both
				.replace('Steel one two three', 'Steel one two three and more')
				.replace('[$a$]),', '[$a$]),\n  [], [],');
			await Promise.all([page, ana].map(has(later)));
			// in the same cell
			await cell(ana, 0, 3).click();
			await toStart(ana);
			await Promise.all([
				ana.keyboard.type('AAAA', { delay: 30 }),
				page.keyboard.type('ZZZZ', { delay: 30 })
			]);
			await Promise.all(
				[page, ana].map(
					has(later.replace('Steel one two three and more', 'AAAASteel one two three and moreZZZZ'))
				)
			);
			// the row goes in which the other one stands
			await win(ana).getByRole('button', { name: 'Row 4', exact: true }).click();
			await ana
				.getByRole('dialog', { name: 'Row 4' })
				.getByRole('button', { name: 'Remove row' })
				.click();
			await cell(page, 0, 3).waitFor({ state: 'detached' });
			ok(!(await text(page)).includes('Steel'));
			// what one goes on writing gets into no other cell
			await page.getByText('isn’t there any more').waitFor();
			const without = await text(page);
			await page.keyboard.type('lost');
			await page.waitForTimeout(400);
			equal(await text(page), without);
			equal(await field(page, 0, 3).count(), 0);
			// one's own undo leaves alone what the other has written
			await ana.keyboard.press(`${mod}+z`);
			await cell(page, 0, 3).waitFor();
			ok((await text(ana)).includes('AAAASteel'));
			// a row just above the cell one writes in
			await cell(page, 0, 3).click();
			await toEnd(page);
			await page.keyboard.type(' 1');
			await holds(ana, 'moreZZZZ 1]');
			await win(ana).getByRole('button', { name: 'Row 4', exact: true }).click();
			await ana
				.getByRole('dialog', { name: 'Row 4' })
				.getByRole('button', { name: 'Insert above' })
				.click();
			await field(page, 0, 4).waitFor();
			await page.keyboard.type(' 2');
			await holds(ana, '[], [],\n  [AAAASteel one two three and moreZZZZ 1 2]');
			await ana.context().close();
		}
	],
	[
		'a reader sees squares and messages, and can’t change anything',
		async (page, app) => {
			const source = '#text(fill: red)[A]\n#block(width: 12)[B]\n#table(columns: 1, [a])\n';
			const id = await open(page, app, { 'main.typ': source });
			const bob = await join(page, app, id, 'bob', 'read');
			await bob.locator('.cm-colour').first().waitFor();
			await bob.locator('.cm-colour').first().click();
			await bob.locator('.cm-problem').first().hover();
			await bob.locator('.cm-fix').waitFor();
			equal(await bob.locator('.cm-fix button').count(), 0);
			equal(await bob.getByRole('dialog').count(), 0);
			equal(await bob.getByRole('button', { name: 'Write 12pt' }).count(), 0);
			await bob.locator('.cm-content').click();
			await bob.keyboard.press('Shift+Alt+F');
			await bob.keyboard.press(`${mod}+p`);
			await bob.getByRole('dialog', { name: 'Quick open' }).getByRole('combobox').fill('table');
			equal(await bob.getByRole('option', { name: /table…/ }).count(), 0);
			equal(await text(page), source);
			await bob.context().close();
		}
	]
]);
