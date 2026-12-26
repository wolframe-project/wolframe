// Long documents: outline, words, finding in all files, sources, spelling, new names:
// `bun tests/browser/long.ts [firefox|chromium]`.
import { deepEqual, equal, ok } from 'node:assert/strict';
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
async function open(page: Page, app: App, files: Record<string, string>, user?: string) {
	const id = await app.doc(files);
	if (user)
		await app.as(`/api/doc/${id}/member/${user}`, {
			method: 'PUT',
			body: '{"role":"read"}',
			headers: { 'content-type': 'application/json' }
		});
	await page.goto(`${user ? app.urlOf(user) : app.url}/d/${id}`);
	await page.waitForSelector('.cm-content');
	await idle(page);
	return id;
}
const text = (page: Page, path: string) =>
	page.evaluate((path) => {
		const ws = (document.querySelector('[data-workspace]') as any).workspace;
		return ws.files.find((f: any) => f.path === path)?.text.toString() as string | undefined;
	}, path);
const until = (page: Page, path: string, text: string) =>
	page.waitForFunction(
		([path, text]) => {
			const ws = (document.querySelector('[data-workspace]') as any).workspace;
			return ws.files.find((f: any) => f.path === path)?.text.toString() === text;
		},
		[path, text]
	);
const paths = (page: Page) =>
	page.evaluate(() =>
		(document.querySelector('[data-workspace]') as any).workspace.files.map((f: any) => f.path)
	);
/** Opens a file, with something selected in it. */
const go = (page: Page, path: string, from: number, to = from) =>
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
const selected = (page: Page) =>
	page.evaluate(() => {
		const { view, file } = (document.querySelector('[data-workspace]') as any).workspace;
		const { from, to } = view.state.selection.main;
		return `${file.path}:${view.state.sliceDoc(from, to)}@${from}`;
	});
const outline = (page: Page) => page.getByRole('region', { name: 'Outline' });
async function quick(page: Page, what: string) {
	await page.keyboard.press(`${mod}+p`);
	await page.getByRole('dialog', { name: 'Quick open' }).getByRole('combobox').fill(what);
}
const undo = (page: Page) => page.getByRole('button', { name: 'Undo' });

const BOOK = {
	'main.typ': 'A few words first.\n\n#include "ch1.typ"\n#include "ch2.typ"\n',
	'ch1.typ': '= Introduction\nHow a thin plate cools.\n\n== What is known\nNot much.\n',
	'ch2.typ': '= The plate\nWe look at a thin plate, and only a plate.\n',
	'lib.typ': '#let plate = 1\n'
};
const HEAT = {
	type: 'book',
	title: 'The Mathematics of Diffusion',
	authors: [{ family: 'Crank', given: 'John' }],
	year: '1975',
	within: '',
	publisher: 'Oxford University Press',
	volume: '',
	issue: '',
	pages: '',
	doi: '10.1000/diffusion',
	isbn: ''
};
/** What our server says to a search. */
async function crossref(page: Page, answer: () => { status?: number; body: unknown }) {
	const asked: string[] = [];
	await page.route('**/api/sources?*', async (route) => {
		asked.push(new URL(route.request().url()).searchParams.get('q')!);
		const { status = 200, body } = answer();
		await route.fulfill({ status, json: body });
	});
	return asked;
}

await run([
	[
		'outline: headings in printed order, the one of the cursor, words',
		async (page, app) => {
			await open(page, app, BOOK);
			const box = outline(page);
			await box.getByRole('button', { name: /^What is known/ }).waitFor();
			const rows = () => box.locator('[data-heading]').allInnerTexts();
			deepEqual(
				(await rows()).map((r) => r.replace(/\s+/g, ' ').trim()),
				['Introduction 11', 'What is known', 'The plate 12']
			);
			ok(await box.getByText('27 words').count(), await box.innerText());
			// it is only asked for again when something has changed
			const asked = await page.evaluate(async () => {
				const { compiler } = (document.querySelector('[data-workspace]') as any).workspace;
				const real = compiler.outline;
				let n = 0;
				compiler.outline = () => (n++, real());
				await new Promise((r) => setTimeout(r, 1500));
				compiler.outline = real;
				return n;
			});
			ok(asked < 2, `${asked} times`);
			// a click goes there, and it is marked then
			await box.getByRole('button', { name: /^The plate/ }).click();
			await page.waitForFunction(
				() =>
					(document.querySelector('[data-workspace]') as any).workspace.file.path === 'ch2.typ' &&
					document.querySelector('[data-heading][aria-current=true]')?.textContent?.includes('The')
			);
			await go(page, 'ch1.typ', 50);
			await box.locator('[aria-current=true]', { hasText: 'What is known' }).waitFor();
			// selected words
			await go(page, 'ch1.typ', 15, 26);
			await box.getByText('3 of 27 words').waitFor();
			await go(page, 'ch1.typ', 15);
			await box.getByText('27 words', { exact: true }).waitFor();
			// it follows what is written
			await go(page, 'ch1.typ', 2);
			await page.keyboard.type('Short ');
			await box.getByRole('button', { name: /^Short Introduction/ }).waitFor();
			// folded away, also after a reload
			await box.getByRole('button', { name: 'Outline' }).click();
			equal(await box.locator('[data-heading]').count(), 0);
			await page.reload();
			await page.waitForSelector('.cm-content');
			await idle(page);
			await box.getByRole('button', { name: 'Outline' }).waitFor();
			await box.getByText('28 words').waitFor();
			equal(await box.locator('[data-heading]').count(), 0);
		}
	],
	[
		'outline: nothing there yet; in a narrow window the click closes the files',
		async (page, app) => {
			await open(page, app, { 'main.typ': '' });
			await outline(page).getByText('Headings of the document appear here.').waitFor();
			await outline(page).getByText('0 words').waitFor();
			await page.setViewportSize({ width: 900, height: 700 });
			await go(page, 'main.typ', 0);
			await page.keyboard.type('= One\nText');
			await page.getByRole('button', { name: 'Show the file list' }).click();
			await outline(page).getByRole('button', { name: /^One/ }).click();
			await outline(page).waitFor({ state: 'detached' });
			equal(await selected(page), 'main.typ:@0');
		}
	],
	[
		'finding in all files: the list, the marks, going there',
		async (page, app) => {
			await open(page, app, BOOK);
			await go(page, 'ch1.typ', 26, 31);
			await page.keyboard.press(`${mod}+Shift+f`);
			const panel = page.getByRole('navigation', { name: 'Find in all files' });
			equal(await panel.getByLabel('Find', { exact: true }).inputValue(), 'plate');
			equal(await page.getByRole('navigation', { name: 'Files', exact: true }).count(), 0);
			await panel.getByText('5 in 3 files').waitFor();
			equal(await panel.locator('[data-hit]').count(), 5);
			await panel.locator('[data-hit]', { hasText: /^\s*….*only a/ }).click();
			equal(await selected(page), 'ch2.typ:plate@48');
			equal(await page.locator('.cm-found').count(), 3);
			// capitals, and a regular expression
			await panel.getByLabel('Find', { exact: true }).fill('the plate');
			await panel.getByText('1 in 1 file', { exact: true }).waitFor();
			await panel.getByLabel('Match case').click();
			await panel.getByText('Not found').waitFor();
			await panel.getByLabel('Regular expression').click();
			await panel.getByLabel('Find', { exact: true }).fill('(');
			await panel.getByText('Not a regular expression').waitFor();
			await panel.getByLabel('Find', { exact: true }).fill('pl\\w+ (c|=)');
			await panel.getByText('2 in 2 files').waitFor();
			// Enter goes through them, Escape goes back to the text
			await page.keyboard.press('Enter');
			equal((await selected(page)).split('@')[0], 'ch1.typ:plate c');
			await page.keyboard.press('Enter');
			equal((await selected(page)).split('@')[0], 'lib.typ:plate =');
			await page.keyboard.press('Escape');
			await page.getByRole('navigation', { name: 'Files', exact: true }).waitFor();
			equal(await page.locator('.cm-found').count(), 0);
			equal(
				await page.evaluate(() => document.activeElement?.classList.contains('cm-content')),
				true
			);
		}
	],
	[
		'replacing in all files: one, all, and back with one key',
		async (page, app) => {
			const id = await open(page, app, BOOK);
			const other = await page.context().newPage();
			await other.goto(`${app.url}/d/${id}`);
			await other.waitForSelector('.cm-content');
			await idle(other);
			await page.bringToFront();
			await go(page, 'ch2.typ', 0);
			await page.keyboard.press(`${mod}+Shift+f`);
			const panel = page.getByRole('navigation', { name: 'Find in all files' });
			await panel.getByLabel('Find', { exact: true }).fill('plate');
			await panel.getByLabel('Replace with').fill('sheet');
			const hit = panel.locator('[data-hit]', { hasText: /^\s*….*only a/ });
			equal(await hit.locator('ins').innerText(), 'sheet');
			await hit.hover();
			await hit.locator('..').getByRole('button', { name: 'Replace', exact: true }).click();
			await until(page, 'ch2.typ', '= The plate\nWe look at a thin plate, and only a sheet.\n');
			await panel.getByText('4 in 3 files').waitFor();
			await panel.getByRole('button', { name: 'Replace all' }).click();
			await page.getByText('4 places in 3 files replaced').waitFor();
			await until(page, 'lib.typ', '#let sheet = 1\n');
			await until(page, 'ch2.typ', '= The sheet\nWe look at a thin sheet, and only a sheet.\n');
			await until(other, 'ch1.typ', BOOK['ch1.typ'].replace('plate', 'sheet'));
			// somebody writes meanwhile: that stays
			await go(other, 'ch1.typ', BOOK['ch1.typ'].length);
			await other.keyboard.type('More.');
			await until(page, 'ch1.typ', BOOK['ch1.typ'].replace('plate', 'sheet') + 'More.');
			await page.locator('.cm-content').focus();
			await page.keyboard.press(`${mod}+z`);
			await until(page, 'lib.typ', BOOK['lib.typ']);
			await until(page, 'ch1.typ', BOOK['ch1.typ'] + 'More.');
			await until(page, 'ch2.typ', '= The plate\nWe look at a thin plate, and only a sheet.\n');
			await page.getByText('Taken back: 4 places in 3 files replaced').waitFor();
			await page.keyboard.press(`${mod}+z`);
			await until(page, 'ch2.typ', BOOK['ch2.typ']);
			// after something was typed the key takes that back first
			await panel.getByRole('button', { name: 'Replace all' }).click();
			await until(page, 'ch2.typ', BOOK['ch2.typ'].replaceAll('plate', 'sheet'));
			await go(page, 'ch2.typ', 0);
			await page.keyboard.type('x');
			await page.keyboard.press(`${mod}+z`);
			await until(page, 'ch2.typ', BOOK['ch2.typ'].replaceAll('plate', 'sheet'));
			await page.keyboard.press(`${mod}+z`);
			await until(page, 'ch2.typ', BOOK['ch2.typ']);
			await panel.getByRole('button', { name: 'Replace all' }).click();
			await until(page, 'ch2.typ', BOOK['ch2.typ'].replaceAll('plate', 'sheet'));
			await page.getByText('5 places in 3 files replaced', { exact: true }).waitFor();
			await undo(page).click();
			await until(page, 'ch2.typ', BOOK['ch2.typ']);
			await until(page, 'lib.typ', BOOK['lib.typ']);
		}
	],
	[
		'a source from Crossref: entry, bibliography and citation at once',
		async (page, app) => {
			const start = 'Heat moves slowly.\n';
			await open(page, app, { 'main.typ': start });
			const asked = await crossref(page, () => ({ body: [HEAT] }));
			await go(page, 'main.typ', 17);
			await page.keyboard.type(' @dif');
			const last = page.locator('.cm-tooltip-autocomplete li', { hasText: 'Find a source…' });
			await last.waitFor();
			await page.waitForTimeout(150);
			await page.keyboard.press('Enter');
			const box = page.getByRole('dialog', { name: 'Find a source' });
			const field = box.getByRole('combobox');
			equal(await field.inputValue(), 'dif');
			await field.fill('crank diffusion');
			await box.getByText('Found at Crossref').waitFor();
			await box.getByText('Crank · 1975 · Oxford University Press').waitFor();
			equal(asked.at(-1), 'crank diffusion');
			await page.keyboard.press('Enter');
			await page.getByText('“The Mathematics of Diffusion” is in refs.bib').waitFor();
			await until(page, 'main.typ', 'Heat moves slowly @crank1975.\n\n#bibliography("refs.bib")\n');
			ok((await text(page, 'refs.bib'))!.startsWith('@book{crank1975,'));
			await idle(page);
			equal(await page.locator('[aria-label="Problems"]').count(), 0);
			// the cursor is behind it
			await page.keyboard.type('!');
			await until(
				page,
				'main.typ',
				'Heat moves slowly @crank1975!.\n\n#bibliography("refs.bib")\n'
			);
			await page.keyboard.press(`${mod}+z`);
			await undo(page).click();
			await page.waitForFunction(
				() => (document.querySelector('[data-workspace]') as any).workspace.files.length === 1
			);
			equal(await text(page, 'main.typ'), 'Heat moves slowly @dif.\n');
		}
	],
	[
		'a source the document has; nothing found; no answer',
		async (page, app) => {
			await open(page, app, {
				'main.typ': 'As in .\n\n$ x $ <eq:x>\n\n#bibliography("a.bib")\n',
				'a.bib':
					'@book{carslaw, author={Carslaw, H. and Jaeger, J.}, title={Conduction of Heat}, year={1959}, doi={10.1000/DIFFUSION}}'
			});
			let answer: { status?: number; body: unknown } = { body: [] };
			await crossref(page, () => answer);
			await go(page, 'main.typ', 6);
			await page.keyboard.type('@');
			const items = page.locator('.cm-tooltip-autocomplete li');
			await items.filter({ hasText: 'Find a source…' }).waitFor();
			// what is there comes first
			ok((await items.count()) >= 3);
			ok((await items.last().innerText()).startsWith('Find a source…'));
			await items.last().click();
			const box = page.getByRole('dialog', { name: 'Find a source' });
			await box.getByText('In this document').waitFor();
			await box.getByText('Carslaw, Jaeger · 1959').waitFor();
			await box.getByRole('combobox').fill('zzzz');
			await box.getByText('Nothing found for that').waitFor();
			// somebody adds a file: what is typed stays
			await page.evaluate(async () => {
				const ws = (document.querySelector('[data-workspace]') as any).workspace;
				const f = ws.files[0];
				ws.sync.doc.getMap('files').get(f.id).set('path', 'b.bib');
				await new Promise((r) => setTimeout(r, 100));
				ws.sync.doc.getMap('files').get(f.id).set('path', f.path);
			});
			equal(await box.getByRole('combobox').inputValue(), 'zzzz');
			answer = { status: 502, body: { message: 'x' } };
			await box.getByRole('combobox').fill('yyyy');
			await box.getByText('Crossref can’t be reached right now').waitFor();
			// the same DOI isn't added twice
			answer = { body: [HEAT] };
			await box.getByRole('combobox').fill('mathematics');
			await box.getByText('Crank · 1975').click();
			await until(page, 'main.typ', 'As in @carslaw.\n\n$ x $ <eq:x>\n\n#bibliography("a.bib")\n');
			deepEqual(await paths(page), ['a.bib', 'main.typ']);
			await box.waitFor({ state: 'detached' });
			// from quick open, in code; Escape leaves everything as it is
			await quick(page, 'find a source');
			await page.keyboard.press('Enter');
			await box.waitFor();
			await page.keyboard.press('Escape');
			await box.waitFor({ state: 'detached' });
			await page.keyboard.type(' #f()');
			await page.keyboard.press('ArrowLeft');
			await until(
				page,
				'main.typ',
				'As in @carslaw #f().\n\n$ x $ <eq:x>\n\n#bibliography("a.bib")\n'
			);
			await quick(page, 'find a source');
			await page.keyboard.press('Enter');
			await box.getByText('Carslaw, Jaeger').click();
			await until(
				page,
				'main.typ',
				'As in @carslaw #f(cite(<carslaw>)).\n\n$ x $ <eq:x>\n\n#bibliography("a.bib")\n'
			);
		}
	],
	[
		'an address is no citation: Enter is a new line',
		async (page, app) => {
			await open(page, app, { 'main.typ': 'x' });
			await go(page, 'main.typ', 1);
			await page.keyboard.type(' hans\\@uni-ulm.de');
			await page.waitForTimeout(400);
			await page.keyboard.press('Enter');
			await until(page, 'main.typ', 'x hans\\@uni-ulm.de\n');
			equal(await page.getByRole('dialog').count(), 0);
		}
	],
	[
		'spelling: marks, suggestions, words of the document, off and on',
		async (page, app) => {
			await open(page, app, { 'main.typ': '= Heat\nThe temprature of a Zwerchplatte.\n' });
			const bad = page.locator('.cm-misspelt');
			await bad.filter({ hasText: 'temprature' }).waitFor({ timeout: 40_000 });
			equal(await bad.count(), 2);
			// not the word that is being written
			await go(page, 'main.typ', 40);
			await page.keyboard.type(' It is colld');
			await page.waitForTimeout(700);
			equal(await bad.filter({ hasText: 'colld' }).count(), 0);
			await page.keyboard.type(' ');
			await bad.filter({ hasText: 'colld' }).waitFor();

			await bad.filter({ hasText: 'temprature' }).click({ button: 'right' });
			const menu = page.getByRole('menu');
			await menu.getByRole('menuitem', { name: 'temperature' }).click();
			await page.waitForFunction(
				() => !document.querySelector('.cm-content')!.textContent!.includes('temprature')
			);
			ok((await text(page, 'main.typ'))!.includes('The temperature of'));
			await bad.filter({ hasText: 'Zwerchplatte' }).click({ button: 'right' });
			await menu.getByRole('menuitem', { name: 'Add to this document’s words' }).click();
			await bad.filter({ hasText: 'Zwerchplatte' }).waitFor({ state: 'detached' });
			equal(await bad.count(), 1);

			await page.getByRole('button', { name: 'More', exact: true }).click();
			await page.getByRole('menuitem', { name: 'Spelling' }).click();
			await bad.first().waitFor({ state: 'detached' });
			await page.getByRole('menuitem', { name: 'Spelling' }).click();
			await bad.first().waitFor();
		}
	],
	[
		'a new name for a label, in all files',
		async (page, app) => {
			const main = '$ x $ <eq:heat>\n\nSee @eq:heat.\n\n#include "b.typ"\n';
			const b = 'As @eq:heat says.\n\n$ y $ <eq:flow>\n';
			await open(page, app, { 'main.typ': main, 'b.typ': b });
			await go(page, 'main.typ', 10);
			await page.keyboard.press('F2');
			const field = page.getByLabel('New name');
			equal(await field.inputValue(), 'eq:heat');
			await page.getByText('3 places in 2 files. Enter renames all').waitFor();
			await field.fill('eq:flow');
			await page.getByText('There is already an “eq:flow” in b.typ').waitFor();
			await page.keyboard.press('Enter');
			equal(await text(page, 'main.typ'), main);
			await field.fill('a b');
			await page.getByText('That can’t be a name').waitFor();
			await field.fill('eq:warm');
			await page.keyboard.press('Enter');
			await until(page, 'main.typ', main.replaceAll('eq:heat', 'eq:warm'));
			await until(page, 'b.typ', b.replace('eq:heat', 'eq:warm'));
			await field.waitFor({ state: 'detached' });
			equal(
				await page.evaluate(() => document.activeElement?.classList.contains('cm-content')),
				true
			);
			await page.keyboard.press(`${mod}+z`);
			await until(page, 'b.typ', b);
			await until(page, 'main.typ', main);
			// Escape leaves it
			await page.keyboard.press('F2');
			await field.fill('other');
			await page.keyboard.press('Escape');
			await field.waitFor({ state: 'detached' });
			equal(await text(page, 'main.typ'), main);
		}
	],
	[
		'a new name for a function, and for the key of a source in its file',
		async (page, app) => {
			await open(page, app, {
				'main.typ':
					'#import "lib.typ": note\n#note[a] @old\n#let f(note) = note\n#bibliography("a.bib")',
				'lib.typ': '#let note(body) = body\n',
				'a.bib': '@book{old, author={A, B}, title={T}, year={1959}}\n'
			});
			await go(page, 'main.typ', 27);
			await page.keyboard.press('F2');
			await page.getByText('3 places in 2 files').waitFor();
			await page.getByLabel('New name').fill('hint');
			await page.keyboard.press('Enter');
			await until(page, 'lib.typ', '#let hint(body) = body\n');
			await until(
				page,
				'main.typ',
				'#import "lib.typ": hint\n#hint[a] @old\n#let f(note) = note\n#bibliography("a.bib")'
			);
			await go(page, 'a.bib', 7);
			await page.keyboard.press('F2');
			await page.getByText('2 places in 2 files').waitFor();
			await page.getByLabel('New name').fill('new1959');
			await page.keyboard.press('Enter');
			await until(page, 'a.bib', '@book{new1959, author={A, B}, title={T}, year={1959}}\n');
			ok((await text(page, 'main.typ'))!.includes('@new1959'));
			// on nothing that has a name
			await go(page, 'lib.typ', 0);
			await page.keyboard.press('F2');
			await page.getByText('Nothing to rename here').waitFor();
		}
	],
	[
		'a file gets another name or folder: the paths to it follow',
		async (page, app) => {
			const main = '#include "ch1.typ"\n#include "parts/ch2.typ"\n';
			await open(page, app, {
				'main.typ': main,
				'ch1.typ': 'One',
				'parts/ch2.typ': '#include "../ch1.typ"'
			});
			const files = page.getByRole('navigation', { name: 'Files', exact: true });
			await files.getByRole('treeitem', { name: 'ch1.typ' }).focus();
			await page.keyboard.press('F2');
			await files.locator('[data-rename]').fill('start.typ');
			await page.keyboard.press('Enter');
			await page.getByText('2 paths to start.typ changed too').waitFor();
			await until(page, 'main.typ', main.replace('ch1', 'start'));
			await until(page, 'parts/ch2.typ', '#include "../start.typ"');
			await idle(page);
			equal(await page.locator('[aria-label="Problems"]').count(), 0);
			await undo(page).click();
			await until(page, 'main.typ', main);
			deepEqual(await paths(page), ['ch1.typ', 'main.typ', 'parts/ch2.typ']);
			// a folder
			await files.getByRole('treeitem', { name: 'parts' }).focus();
			await page.keyboard.press('F2');
			await files.locator('[data-rename]').fill('all');
			await page.keyboard.press('Enter');
			await until(page, 'main.typ', main.replace('parts', 'all'));
			deepEqual(await paths(page), ['all/ch2.typ', 'ch1.typ', 'main.typ']);
		}
	],
	[
		'who can only read: finds and sees the outline, changes nothing',
		async (page, app) => {
			await open(page, app, { ...BOOK, 'ch1.typ': '= One\nA temprature.' }, 'ana');
			await outline(page).getByRole('button', { name: /^One/ }).waitFor();
			await go(page, 'lib.typ', 6);
			await page.keyboard.press('F2');
			await page.keyboard.press(`${mod}+Shift+f`);
			const panel = page.getByRole('navigation', { name: 'Find in all files' });
			await panel.getByLabel('Find', { exact: true }).fill('plate');
			await panel.getByText('4 in 2 files').waitFor();
			equal(await page.getByLabel('New name').count(), 0);
			equal(await panel.getByLabel('Replace with').count(), 0);
			equal(await panel.getByRole('button', { name: 'Replace all' }).count(), 0);
			await quick(page, 'source');
			await page.getByText('Nothing with that name in this document').waitFor();
			await page.keyboard.press('Escape');
			await page.getByRole('button', { name: 'More', exact: true }).click();
			equal(await page.getByRole('menuitem', { name: 'Spelling' }).count(), 0);
		}
	]
]);
