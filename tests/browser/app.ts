// Documents, files and the top bar: `bun tests/browser/app.ts [firefox|chromium]`.
import { deepEqual, equal, ok } from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { Page } from 'playwright-core';
import { run, type App } from './app-server.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
	'base64'
);

const item = (page: Page, name: string | RegExp) => page.getByRole('menuitem', { name });
const button = (page: Page, name: string | RegExp, exact = true) =>
	page.getByRole('button', { name, exact: typeof name === 'string' ? exact : undefined });
const tile = (page: Page, title: string) => page.locator('[data-doc]', { hasText: title });
const folder = (page: Page, name: string) => page.locator('[data-folder]', { hasText: name });
const file = (page: Page, path: string) => page.locator(`[role=treeitem][data-path="${path}"]`);
const dialog = (page: Page) => page.locator('[role=dialog], [role=alertdialog]');

async function menuOf(page: Page, name: string, entry: string) {
	await button(page, `More for ${name}`).click();
	await item(page, entry).click();
}
/** The editor is there, and everything is compiled and on the server. */
const settled = async (page: Page) => {
	await page.waitForSelector('.cm-content');
	await page.evaluate(async () => {
		const ws = (document.querySelector('[data-workspace]') as any).workspace;
		const wait = () => new Promise((r) => setTimeout(r, 20));
		while (!ws.compiler) await wait();
		await ws.compiler.idle();
		while (ws.sync.status !== 'saved') await wait();
	});
};
const open = async (page: Page, app: App, id: string) => {
	await page.goto(`${app.url}/d/${id}`);
	await settled(page);
};
const paths = (page: Page): Promise<string[]> =>
	page.evaluate(() =>
		(document.querySelector('[data-workspace]') as any).workspace.files.map((f: any) => f.path)
	);
const source = (page: Page): Promise<string> =>
	page.evaluate(() =>
		(document.querySelector('[data-workspace]') as any).workspace.file.text.toString()
	);
const problems = (page: Page): Promise<string[]> =>
	page.evaluate(() =>
		(document.querySelector('[data-workspace]') as any).workspace.compiler.problems.map(
			(p: any) => p.message
		)
	);
const write = async (page: Page, text: string) => {
	await page.locator('.cm-content').click();
	await page.keyboard.press(`${mod}+End`);
	await page.keyboard.type(text);
};
async function downloaded(page: Page, click: () => Promise<void>) {
	const [d] = await Promise.all([page.waitForEvent('download'), click()]);
	return { name: d.suggestedFilename(), bytes: await readFile(await d.path()) };
}
/** What the server has. */
async function stored(app: App, id: string) {
	const { unzip } = await import('../../src/lib/zip.ts');
	const r = await app.as(`/api/doc/${id}/zip`);
	const all = unzip(new Uint8Array(await r.arrayBuffer()));
	return Object.fromEntries(all.map((f) => [f.path, new TextDecoder().decode(f.bytes)]));
}
const idOf = (page: Page) => page.url().split('/d/')[1];
/** Every browser gets documents of its own names: they share one server and one user. */
const named = (page: Page, name: string) =>
	`${name} ${page.context().browser()!.browserType().name()}`;

await run([
	[
		'a new document: write, add a picture, use it, PDF',
		async (page, app) => {
			await page.goto(app.url);
			await button(page, 'New').click();
			await item(page, 'Blank document').click();
			await page.waitForURL('**/d/*');
			await settled(page);
			await write(page, 'Hello ');
			await page
				.getByLabel('Upload files')
				.setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG });
			await file(page, 'dot.png').click();
			await page.getByRole('img', { name: 'dot.png' }).waitFor();
			await button(page, 'Insert at the cursor').click();
			equal(await source(page), 'Hello #image("dot.png")');
			await settled(page);
			deepEqual(await problems(page), []);

			await button(page, 'Untitled').click();
			await page.keyboard.type('My: thesis');
			await page.keyboard.press('Enter');
			const pdf = await downloaded(page, () => button(page, 'PDF').click());
			equal(pdf.name, 'My- thesis.pdf');
			equal(pdf.bytes.subarray(0, 4).toString(), '%PDF');
			equal((await (await app.as(`/api/doc/${idOf(page)}`)).json()).title, 'My: thesis');
		}
	],
	[
		'files: new, renamed, into folders, main file, deleted and back',
		async (page, app) => {
			const id = await app.doc({ 'main.typ': '#include "a.typ"', 'a.typ': 'A', 'img/x.typ': 'x' });
			await open(page, app, id);
			// the main file keeps being the main file
			await file(page, 'main.typ').click();
			await page.keyboard.press('F2');
			await page.keyboard.type('thesis'); // the ending isn't selected
			await page.keyboard.press('Enter');
			await file(page, 'thesis.typ').waitFor();
			await settled(page);
			deepEqual(await problems(page), []);
			ok((await file(page, 'thesis.typ').textContent())!.includes('main'));

			// a name that is taken
			await file(page, 'a.typ').click();
			await page.keyboard.press('F2');
			await page.keyboard.type('thesis');
			await page.keyboard.press('Enter');
			await page.getByText('There is already a thesis.typ').waitFor();
			await page.keyboard.press('Escape');
			await file(page, 'a.typ').waitFor();

			await button(page, 'New file, folder or upload').click();
			await item(page, 'New folder').click();
			await page.keyboard.type('parts');
			await page.keyboard.press('Enter');
			await file(page, 'a.typ').dragTo(file(page, 'parts'));
			await file(page, 'parts/a.typ').waitFor();
			await menuOf(page, 'parts/a.typ', 'Use as main file');
			await file(page, 'parts/a.typ').getByText('main', { exact: true }).waitFor(); // the server has answered
			await settled(page);
			equal((await problems(page)).length, 0);

			await menuOf(page, 'img', 'Delete');
			await file(page, 'img').waitFor({ state: 'detached' });
			await page.locator('li', { hasText: 'is deleted' }).getByText('Undo').click();
			await file(page, 'img/x.typ').waitFor();

			await button(page, 'New file, folder or upload').click();
			await item(page, 'New file').click();
			await page.keyboard.type('refs.bib');
			await page.keyboard.press('Enter');
			await settled(page);
			ok((await paths(page)).some((p) => p.endsWith('refs.bib')));
			deepEqual(Object.keys(await stored(app, id)).sort(), (await paths(page)).sort());
		}
	],
	[
		'upload: a name that is taken asks',
		async (page, app) => {
			const id = await app.doc({ 'main.typ': 'one' });
			await open(page, app, id);
			const upload = (text: string) =>
				page
					.getByLabel('Upload files')
					.setInputFiles({ name: 'main.typ', mimeType: '', buffer: Buffer.from(text) });
			await upload('two');
			await dialog(page).getByText('main.typ is already there').waitFor();
			await button(page, 'Keep both').click();
			await file(page, 'main (2).typ').waitFor();
			await upload('three');
			await button(page, 'Replace').click();
			await dialog(page).waitFor({ state: 'detached' });
			await settled(page);
			deepEqual(await stored(app, id), { 'main.typ': 'three', 'main (2).typ': 'two' });
		}
	],
	[
		'a ZIP out and in; one that is refused',
		async (page, app) => {
			const title = named(page, 'Packed');
			await open(
				page,
				app,
				await app.doc({ 'main.typ': '#include "b/c.typ"', 'b/c.typ': 'C' }, title)
			);
			await write(page, ' new');
			await button(page, 'More').click();
			const out = await downloaded(page, () => item(page, 'Download as ZIP').click());
			equal(out.name, `${title}.zip`);

			await page.getByRole('link', { name: 'Documents' }).click();
			await page.getByLabel('Import a ZIP').setInputFiles({
				name: `${title} again.zip`,
				mimeType: 'application/zip',
				buffer: out.bytes
			});
			await button(page, `${title} again`).waitFor();
			await settled(page);
			deepEqual(await stored(app, idOf(page)), {
				'main.typ': '#include "b/c.typ" new',
				'b/c.typ': 'C'
			});

			await page.goBack();
			await page
				.getByLabel('Import a ZIP')
				.setInputFiles({ name: 'bad.zip', mimeType: '', buffer: Buffer.from('nothing') });
			await dialog(page).getByText('bad.zip was not imported').waitFor();
			await dialog(page).getByText('This is not a ZIP file').waitFor();
			await button(page, 'OK').click();
		}
	],
	[
		'documents: rename, copy, delete with undo, trash and back',
		async (page, app) => {
			const [a, b] = [named(page, 'Report'), named(page, 'Report two')];
			await app.doc({ 'main.typ': 'x' }, a);
			await page.goto(app.url);
			await menuOf(page, a, 'Rename');
			await page.keyboard.type(b);
			await page.keyboard.press('Enter');
			await tile(page, b).waitFor();
			await menuOf(page, b, 'Make a copy');
			await tile(page, `${b} (copy)`).waitFor();
			await menuOf(page, `${b} (copy)`, 'Delete');
			await page.getByText(`“${b} (copy)” is in the trash`).waitFor();
			await tile(page, `${b} (copy)`).waitFor({ state: 'detached' });
			await button(page, 'Undo').click();
			await tile(page, `${b} (copy)`).waitFor();
			await menuOf(page, `${b} (copy)`, 'Delete');
			await tile(page, `${b} (copy)`).waitFor({ state: 'detached' });
			await page.getByRole('link', { name: 'Trash' }).click();
			const gone = tile(page, `${b} (copy)`);
			await gone.getByText('Gone on').waitFor();
			await gone.getByRole('button', { name: 'Restore' }).click();
			await gone.waitFor({ state: 'detached' });
			await page.getByRole('link', { name: 'Documents' }).first().click();
			await tile(page, `${b} (copy)`).waitFor();
		}
	],
	[
		'folders: made, filled by dragging and by the dialog, deleted',
		async (page, app) => {
			const [f, g] = [named(page, 'Physics'), named(page, 'Winter')];
			const [a, b] = [named(page, 'Sheet A'), named(page, 'Sheet B')];
			await app.doc({ 'main.typ': 'x' }, a);
			await app.doc({ 'main.typ': 'x' }, b);
			await page.goto(app.url);
			await button(page, 'New').click();
			await item(page, 'New folder').click();
			await page.getByLabel('New name').waitFor();
			await page.keyboard.type(f);
			await page.keyboard.press('Enter');
			await tile(page, a).dragTo(folder(page, f));
			await tile(page, a).waitFor({ state: 'detached' });
			await folder(page, f).getByText('1 document').waitFor();

			await folder(page, f).getByRole('link').click();
			await tile(page, a).waitFor();
			await button(page, 'New').click();
			await item(page, 'New folder').click();
			await page.getByLabel('New name').waitFor();
			await page.keyboard.type(g);
			await page.keyboard.press('Enter');
			await folder(page, g).waitFor();
			await page.getByRole('link', { name: 'Documents', exact: true }).last().click();

			await menuOf(page, b, 'Move to…');
			await dialog(page).getByRole('option', { name: g }).click();
			await button(page, 'Move').click();
			await folder(page, f).getByText('2 documents').waitFor();

			await menuOf(page, f, 'Delete');
			await dialog(page).getByText('Only the folder goes').waitFor();
			await button(page, 'Delete folder').click();
			await tile(page, a).waitFor();
			await folder(page, g).getByText('1 document').waitFor();
		}
	],
	[
		'copy of a document; search inside the text',
		async (page, app) => {
			const title = named(page, 'Template');
			const word = `Zebra${named(page, '').trim()}`;
			await app.doc({ 'main.typ': 'Nothing', 'ch.typ': `A ${word} runs` }, title);
			await page.goto(app.url);
			await button(page, 'New').click();
			await item(page, 'Copy of a document…').click();
			await dialog(page).getByLabel('Search').fill(title.toLowerCase());
			await dialog(page).getByRole('option', { name: title }).click();
			await button(page, 'Create').click();
			await button(page, `${title} (copy)`).waitFor();
			await settled(page);
			deepEqual((await paths(page)).sort(), ['ch.typ', 'main.typ']);

			await page.getByRole('link', { name: 'Documents' }).click();
			const hit = page.getByRole('link', { name: title }).filter({ hasText: 'ch.typ' }).first();
			for (let i = 0; ; i++) {
				// the index follows a moment after the last edit
				await page.getByLabel('Search titles and text').fill('');
				await page.getByLabel('Search titles and text').fill(word.slice(0, -1));
				if (
					await hit.waitFor({ timeout: 1500 }).then(
						() => true,
						() => i > 6
					)
				)
					break;
			}
			equal(await hit.locator('mark').textContent(), word);
			await page.getByLabel('Search titles and text').press('Enter');
			await page.waitForURL('**/d/*');
		}
	],
	[
		'reload directly after typing keeps the last letters',
		async (page, app) => {
			const id = await app.doc({ 'main.typ': '' });
			await open(page, app, id);
			await write(page, 'the very last letters');
			await page.reload();
			await settled(page);
			equal(await source(page), 'the very last letters');
			equal((await stored(app, id))['main.typ'], 'the very last letters');

			app.blocked.set(`/api/doc/${id}`, 401);
			await write(page, ', signed out');
			await page.reload();
			await page.getByText('Signed out, kept in this browser').waitFor();
			equal(await source(page), 'the very last letters, signed out');
			app.blocked.delete(`/api/doc/${id}`);
			await page.evaluate(() => window.dispatchEvent(new Event('focus')));
			await settled(page);
			equal((await stored(app, id))['main.typ'], 'the very last letters, signed out');
		}
	],
	[
		'signed out while typing: says so, and sends the rest afterwards',
		async (page, app) => {
			const id = await app.doc({ 'main.typ': '' });
			await open(page, app, id);
			app.blocked.set(id, 401);
			await write(page, 'kept');
			await page.getByText('Signed out, kept in this browser').waitFor();
			await button(page, 'Sign in').waitFor();
			equal((await stored(app, id))['main.typ'], '');
			app.blocked.delete(id);
			await page.evaluate(() => window.dispatchEvent(new Event('focus')));
			await settled(page);
			equal((await stored(app, id))['main.typ'], 'kept');
		}
	],
	[
		'access lost with unsent text: saved as a new document',
		async (page, app) => {
			const id = await app.doc({ 'main.typ': 'a' }, named(page, 'Shared'));
			await open(page, app, id);
			app.blocked.set(id, 404);
			await write(page, 'bc');
			await dialog(page).getByText('You no longer have access to this document').waitFor();
			await button(page, 'Later').click();
			await button(page, 'Keep my changes…').click();
			await button(page, 'Save as a new document').click();
			await page.waitForURL((u) => u.pathname.startsWith('/d/') && !u.pathname.includes(id));
			await settled(page);
			equal(await source(page), 'abc');
			app.blocked.delete(id);
			const left = await page.evaluate(async () =>
				(await indexedDB.databases()).map((d) => d.name)
			);
			ok(!left.some((n) => n!.includes(id)), left.join());
		}
	],
	[
		'signing out with unsent text asks; the rest is removed from this browser',
		async (page, app) => {
			await page.route('http://auth.test/**', (r) => r.fulfill({ body: 'bye' }));
			const title = named(page, 'Unsent');
			const sent = await app.doc({ 'main.typ': 'a' });
			await open(page, app, sent);
			const id = await app.doc({ 'main.typ': 'a' }, title);
			await open(page, app, id);
			app.blocked.set(id, 502);
			await write(page, 'b');
			await page.getByText('Offline, kept in this browser').waitFor();
			await button(page, 'More').click();
			await item(page, 'Sign out').click();
			await dialog(page)
				.getByText(`“${title}” has changes that are only in this browser`)
				.waitFor();
			await button(page, 'Keep and sign out').click();
			await page.waitForURL('http://auth.test/logout');
			app.blocked.delete(id);
			await page.goto(app.url);
			const left = await page.evaluate(async () =>
				(await indexedDB.databases()).map((d) => d.name!).filter((n) => n.startsWith('wolframe:'))
			);
			equal(left.length, 1);
			ok(left[0].includes(id));
			await open(page, app, id);
			equal((await stored(app, id))['main.typ'], 'ab');
		}
	],
	[
		'signing out in one tab: the other goes too, with what was typed kept or sent',
		async (page, app) => {
			const context = page.context();
			await context.route('http://auth.test/**', (r) => r.fulfill({ body: 'bye' }));
			const id = await app.doc({ 'main.typ': 'a' });
			await open(page, app, id);
			const other = await context.newPage();
			await other.goto(app.url);
			app.blocked.set(id, 502);
			await write(page, 'b');
			await page.getByText('Offline, kept in this browser').waitFor();
			await button(other, 'More').click();
			await item(other, 'Sign out').click();
			await button(other, 'Keep and sign out').click();
			await other.waitForURL('http://auth.test/logout');
			await page.waitForURL('http://auth.test/logout');
			app.blocked.delete(id);
			await open(page, app, id);
			equal(await source(page), 'ab');
			equal((await stored(app, id))['main.typ'], 'ab');
		}
	],
	[
		'the copy is deleted under an open document: typing goes on',
		async (page, app) => {
			const id = await app.doc({ 'main.typ': 'a' });
			await open(page, app, id);
			await page.evaluate(async (id) => {
				const name = (await indexedDB.databases()).find((d) => d.name!.includes(id))!.name!;
				await new Promise((ok) => (indexedDB.deleteDatabase(name).onsuccess = ok));
			}, id);
			await write(page, 'bcd');
			await settled(page);
			equal(await page.locator('.cm-content').textContent(), 'abcd');
			equal((await stored(app, id))['main.typ'], 'abcd');
		}
	],
	[
		'typed offline, then back to the list: sent from there',
		async (page, app) => {
			const id = await app.doc({ 'main.typ': 'a' });
			await open(page, app, id);
			app.blocked.set(id, 502);
			await write(page, 'b');
			await page.getByText('Offline, kept in this browser').waitFor();
			await page.getByRole('link', { name: 'Documents' }).click();
			await page.getByLabel('Search titles and text').waitFor();
			await page.waitForTimeout(1500);
			app.blocked.delete(id);
			await page.evaluate(() => window.dispatchEvent(new Event('online')));
			for (let i = 0; i < 50 && (await stored(app, id))['main.typ'] !== 'ab'; i++)
				await page.waitForTimeout(100);
			equal((await stored(app, id))['main.typ'], 'ab');
		}
	],
	[
		'the server has lost a document: its owner can save the copy as a new one',
		async (page, app) => {
			const id = await app.doc({ 'main.typ': 'after the backup' }, named(page, 'Lost'));
			await open(page, app, id);
			await page.goto(app.url);
			app.blocked.set(`/api/doc/${id}`, 404);
			await page.goto(`${app.url}/d/${id}`);
			await button(page, 'Save as a new document').click();
			await page.waitForURL((u) => u.pathname.startsWith('/d/') && !u.pathname.includes(id));
			await settled(page);
			equal((await stored(app, idOf(page)))['main.typ'], 'after the backup');
			app.blocked.delete(`/api/doc/${id}`);
		}
	],
	[
		'a PDF in a document is shown',
		async (page, app) => {
			await open(page, app, await app.doc({ 'main.typ': 'Hi' }));
			const pdf = await downloaded(page, () => button(page, 'PDF').click());
			await page
				.getByLabel('Upload files')
				.setInputFiles({ name: 'x.pdf', mimeType: 'application/pdf', buffer: pdf.bytes });
			await file(page, 'x.pdf').click();
			await page.locator('iframe').waitFor();
			// what is blocked is reported in the console, which fails the test
			await page.waitForTimeout(1500);
			if (process.env.SHOTS)
				await page.screenshot({ path: `${process.env.SHOTS}/${named(page, 'pdf')}.png` });
		}
	],
	[
		'a deleted file can be brought back for a while',
		async (page, app) => {
			await open(page, app, await app.doc({ 'main.typ': 'a', 'b.typ': 'b' }));
			await menuOf(page, 'b.typ', 'Delete');
			await file(page, 'b.typ').waitFor({ state: 'detached' });
			await page.mouse.move(5, 5);
			await page.waitForTimeout(6000);
			await button(page, 'Undo').click();
			await file(page, 'b.typ').waitFor();
		}
	],
	[
		'the first page is the picture of the document',
		async (page, app) => {
			const title = named(page, 'Pictured');
			await open(page, app, await app.doc({ 'main.typ': '#set page(fill: red)\nHi' }, title));
			await page.getByRole('link', { name: 'Documents' }).click();
			const img = tile(page, title).locator('img');
			await img.waitFor();
			const red = await img.evaluate(async (i: HTMLImageElement) => {
				await i.decode();
				const c = document.createElement('canvas').getContext('2d')!;
				c.drawImage(i, 0, 0);
				return [...c.getImageData(5, 5, 1, 1).data];
			});
			ok(red[0] > 200 && red[1] < 100 && red[2] < 100, red.join());
		}
	],
	[
		'panes, appearance and dark pages are remembered',
		async (page, app) => {
			await page.emulateMedia({ colorScheme: 'light' });
			const id = await app.doc({ 'main.typ': 'a' });
			await open(page, app, id);
			const nav = page.getByRole('navigation', { name: 'Files' });
			const width = async () => (await nav.boundingBox())!.width;
			equal(await width(), 240);
			const grip = (await page
				.getByRole('separator', { name: 'Width of the files' })
				.boundingBox())!;
			await page.mouse.move(grip.x + grip.width / 2, 400);
			await page.mouse.down();
			await page.mouse.move(grip.x + grip.width / 2 + 60, 400, { steps: 3 });
			await page.mouse.up();
			equal(Math.round(await width()), 300);

			await button(page, 'More').click();
			equal(await item(page, /Dark pages/).count(), 0);
			await item(page, /Appearance/).click();
			await item(page, /Appearance/).click();
			await item(page, /Appearance\s*Dark/).waitFor();
			await item(page, /Dark pages/).click();
			await page.keyboard.press('Escape');
			await page.locator('[data-page][data-dark]').waitFor();
			await button(page, 'More').click();
			await item(page, /^Preview/).click();
			await page.keyboard.press('Escape');
			await page.reload();
			await settled(page);
			equal(Math.round(await width()), 300);
			equal(await page.getByRole('region', { name: 'Preview' }).count(), 0);
			ok(await page.evaluate(() => document.documentElement.classList.contains('dark')));
			await page.setViewportSize({ width: 900, height: 800 });
			await nav.waitFor({ state: 'detached' });
			await button(page, 'Show the file list').click();
			await nav.waitFor();
		}
	],
	[
		'settings: title, main file, delete',
		async (page, app) => {
			const title = named(page, 'Set');
			await open(page, app, await app.doc({ 'main.typ': 'a', 'other.typ': '#nope' }, title));
			await button(page, 'More').click();
			await item(page, 'Document settings…').click();
			await page.getByLabel('Title').fill(`${title} up`);
			await page.getByLabel('Main file').click();
			await page.getByRole('option', { name: 'other.typ' }).click();
			await button(page, 'Done').click();
			await button(page, `${title} up`).waitFor();
			await page.getByRole('region', { name: 'Problems' }).getByText('other.typ:1').waitFor();
			await button(page, 'More').click();
			await item(page, 'Document settings…').click();
			await button(page, 'Delete document').click();
			await page.getByText(`“${title} up” is in the trash`).waitFor();
			equal(await tile(page, `${title} up`).count(), 0);
		}
	],
	[
		'find and replace',
		async (page, app) => {
			await open(page, app, await app.doc({ 'main.typ': 'Error error errors' }));
			await page.locator('.cm-content').click();
			await page.keyboard.press(`${mod}+f`);
			await page.getByLabel('Find', { exact: true }).fill('error');
			equal(await page.locator('.cm-searchMatch').count(), 3);
			await button(page, 'Match case').click();
			equal(await page.locator('.cm-searchMatch').count(), 2);
			await page.getByLabel('Replace with').fill('fault');
			await button(page, 'Replace all').click();
			equal(await source(page), 'Error fault faults');
			await page.keyboard.press('Escape');
			await page.getByLabel('Find', { exact: true }).waitFor({ state: 'detached' });
			await settled(page);
			await page.keyboard.press(`${mod}+s`);
			await page.getByText('Everything is saved').waitFor();
		}
	],
	[
		'the preview says that it is getting ready, or has stopped',
		async (page, app) => {
			await page.addInitScript(() => {
				const all: Worker[] = ((window as any).workers = []);
				const Real = Worker;
				window.Worker = class extends Real {
					constructor(url: string | URL, o?: WorkerOptions) {
						super(url, o);
						all.push(this);
					}
				};
			});
			const id = await app.doc({ 'main.typ': 'a' });
			await page.goto(`${app.url}/d/${id}`);
			await page.getByText('Preparing the preview…').waitFor();
			await settled(page);
			await page.getByText('Preparing the preview…').waitFor({ state: 'detached' });
			for (let i = 0; i < 4; i++) {
				await page.evaluate(() =>
					(window as any).workers.at(-1).dispatchEvent(new ErrorEvent('error', { message: 'boom' }))
				);
				await settled(page);
			}
			await page.getByText('The preview stopped after several crashes').waitFor();
			await button(page, 'Start again').click();
			await page.getByText('The preview stopped').waitFor({ state: 'detached' });
			await settled(page);
		}
	],
	[
		'a document that does not exist leads back to the list',
		async (page, app) => {
			await page.goto(`${app.url}/d/nothing`);
			await page.getByText("This document doesn't exist, or you have no access to it").waitFor();
			await page.waitForURL(`${app.url}/`);
		}
	],
	[
		'own packages: new, imported, released, raised, a template, the ZIP',
		async (page, app) => {
			const name = `pkg-${page.context().browser()!.browserType().name()}`;
			await page.goto(app.url);
			await button(page, 'New').click();
			await item(page, 'New package…').click();
			await page.getByLabel('Name', { exact: true }).fill('Übungs Blatt');
			await page.getByText('Only small letters, digits').waitFor();
			equal(await button(page, 'Create').isDisabled(), true);
			await page.getByLabel('Name', { exact: true }).fill(name);
			await page.getByText(`Imported as @markus/${name}:0.1.0`).waitFor();
			await button(page, 'Create').click();
			await page.waitForURL('**/d/*');
			await settled(page);
			deepEqual(await problems(page), []);
			deepEqual(await paths(page), ['example.typ', 'lib.typ', 'template/main.typ', 'typst.toml']);
			const pkg = idOf(page);

			// released for the first time
			await button(page, 'Release…').click();
			await dialog(page).getByText(`#import "@markus/${name}:0.1.0": *`).waitFor();
			await dialog(page).getByText('All 4 files of this document go out, drafts too.').waitFor();
			await dialog(page).getByText('example.typ, lib.typ, template/main.typ, typst.toml').waitFor();
			await button(page, 'Release 0.1.0').click();
			await dialog(page).getByText('Nothing has changed since then.').waitFor();
			await button(page, 'Done').click();

			// changed since
			await file(page, 'lib.typ').click();
			await write(page, '\n#let more = 1');
			await page.getByText("Your changes aren't in 0.1.0").waitFor();
			await button(page, 'Release…').click();
			await dialog(page).getByText('0.2.0').click();
			await dialog(page).getByText('All 4 files of this document go out, drafts too.').waitFor();
			await button(page, 'Release 0.2.0').click();
			await dialog(page).getByText('Nothing has changed since then.').waitFor();
			equal(
				await dialog(page)
					.getByLabel(/^Download \d/)
					.count(),
				2
			);
			await button(page, 'Done').click();
			const now = await stored(app, pkg);
			ok(now['typst.toml'].includes('version = "0.2.0"'));
			ok(now['template/main.typ'].includes(`"@markus/${name}:0.2.0"`));

			// only the number; then a mistake in typst.toml
			await write(page, '\n#let most = 2');
			await page.getByText("Your changes aren't in 0.2.0").waitFor();
			await button(page, 'Release…').click();
			await button(page, 'Only change the number').click();
			await settled(page);
			await button(page, 'Release…').click();
			await button(page, 'Release 0.2.1').waitFor();
			await button(page, 'Cancel').click();
			await file(page, 'typst.toml').click();
			await write(page, 'x y');
			await settled(page);
			await button(page, 'Release…').click();
			await dialog(page)
				.getByText(/^typst\.toml, line \d+:/)
				.waitFor();
			equal(await button(page, 'Release', true).isDisabled(), true);
			await button(page, 'Open typst.toml').click();
			await page.keyboard.press('Escape');

			// a document from its template
			await page.goto(app.url);
			ok((await tile(page, name).textContent())!.includes('Package · '));
			await button(page, 'New').click();
			await item(page, 'From a template…').click();
			await dialog(page).getByText(`${name} 0.2.0`).click();
			await button(page, 'Create').click();
			await page.waitForURL('**/d/*');
			await settled(page);
			deepEqual(await problems(page), []);
			deepEqual(await paths(page), ['main.typ']);
			equal(await button(page, 'Release…').count(), 0);

			const { unzip } = await import('../../src/lib/zip.ts');
			await button(page, 'More').click();
			const z = await downloaded(page, () => item(page, 'Download as ZIP').click());
			const inside = unzip(new Uint8Array(z.bytes)).map((f) => f.path);
			ok(inside.includes(`typst-packages/markus/${name}/0.2.0/lib.typ`), inside.join());
			ok(inside.includes('typst-packages/README.txt'));
		}
	],
	[
		'own packages: one in the trash still works, with a warning, and can be restored',
		async (page, app) => {
			const name = `trash-${page.context().browser()!.browserType().name()}`;
			const pkg = await app.doc({
				'typst.toml': `[package]\nname = "${name}"\nversion = "1.0.0"\nentrypoint = "lib.typ"`,
				'lib.typ': '#let thing = [Thing]'
			});
			const line = `#import "@markus/${name}:1.0.0": thing`;
			await open(page, app, await app.doc({ 'main.typ': `${line}\n#thing` }));
			await settled(page);
			deepEqual(await problems(page), []);
			const trash = () =>
				app.as(`/api/doc/${pkg}`, {
					method: 'DELETE',
					headers: { 'content-type': 'application/json' }
				});
			equal((await trash()).status, 200);
			const list = page.getByRole('region', { name: 'Problems' });
			await list.getByText(`@markus/${name}:1.0.0 is in the trash`).waitFor();
			await list.getByText(/^It still works here, until it is gone for good on \d+ \w+/).waitFor();
			await list.getByText('main.typ:1').waitFor();
			await page.locator('.cm-problem-warning').first().waitFor();
			if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
			await list.getByRole('button', { name: 'Restore' }).click();
			await list.waitFor({ state: 'detached' });
			equal((await app.as(`/api/doc/${pkg}/state`)).status, 200);
			// without the import nothing is said about it
			await trash();
			await list.waitFor();
			await page.evaluate(() => {
				const t = (document.querySelector('[data-workspace]') as any).workspace.file.text;
				t.delete(0, t.length);
			});
			await list.waitFor({ state: 'detached' });
		}
	],
	[
		'own packages: completed first, and Ctrl+click opens them',
		async (page, app) => {
			const name = `jump-${page.context().browser()!.browserType().name()}`;
			const files = {
				'typst.toml': `[package]\nname = "${name}"\nversion = "1.0.0"\nentrypoint = "lib.typ"\ndescription = "Boxes"`,
				'lib.typ': '#let other = 1\n#let thing = [Thing]\n'
			};
			const pkg = await app.doc(files);
			await open(page, app, await app.doc({ 'main.typ': '' }));
			await write(page, `#import "@${name}`);
			const li = page.locator('.cm-tooltip-autocomplete li').first();
			await li.getByText(`@markus/${name}:1.0.0`).waitFor();
			ok((await li.textContent())!.includes('Not released · Boxes'));
			await page.waitForTimeout(100);
			await li.click();
			await page.keyboard.press('End');
			await page.keyboard.type(': thing');
			await page.keyboard.press('Enter');
			await page.keyboard.type('#thing');
			await page.keyboard.press('Escape');
			await settled(page);
			deepEqual(await problems(page), []);
			const word = page
				.locator('.cm-line', { hasText: /^#thing/ })
				.locator('span')
				.last();
			const [tab] = await Promise.all([
				page.context().waitForEvent('page'),
				word.click({ modifiers: [mod] })
			]);
			await settled(tab);
			await tab.waitForFunction(() => {
				const v = (document.querySelector('.cm-content') as any).cmTile.view;
				return v.state.selection.main.head === '#let other = 1\n#let '.length;
			});
			equal(new URL(tab.url()).pathname + new URL(tab.url()).search, `/d/${pkg}`);
			// only once: not again whenever a file is added
			await file(tab, 'typst.toml').click();
			await tab
				.getByLabel('Upload files')
				.setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG });
			await file(tab, 'dot.png').waitFor();
			await file(tab, 'typst.toml').click();
			await tab.evaluate(() => {
				const doc = (document.querySelector('[data-workspace]') as any).workspace.sync.doc;
				const map = doc.getMap('files');
				map.delete([...map.keys()].find((k: string) => map.get(k).get('path') === 'dot.png'));
			});
			await file(tab, 'dot.png').waitFor({ state: 'detached' });
			ok((await source(tab)).includes('[package]'));
			await tab.close();

			// one that somebody else made, and released
			const theirs = app.server.as('eve');
			const { zip } = await import('../../src/lib/zip.ts');
			const bytes = zip(
				Object.entries(files).map(([path, t]) => ({
					path,
					bytes: new TextEncoder().encode(t.replaceAll(name, `eve-${name}`))
				}))
			);
			const made = await theirs('/api/import?title=E', {
				method: 'POST',
				body: bytes as Uint8Array<ArrayBuffer>,
				headers: { 'content-type': 'application/octet-stream' }
			});
			const { id } = (await made.json()) as { id: string };
			const r = await theirs(`/api/doc/${id}/release`, {
				method: 'POST',
				body: '{"version":"1.0.0","reach":{"who":"public"}}'
			});
			equal(r.status, 200);
			await open(
				page,
				app,
				await app.doc({ 'main.typ': `#import "@eve/eve-${name}:1.0.0": thing\n#thing` })
			);
			await word.click({ modifiers: [mod] });
			await page.getByText(`You can use “eve-${name}”, but not open its document`).waitFor();
		}
	]
]);
