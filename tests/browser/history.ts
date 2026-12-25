// Earlier versions, going back, the admin's archive: `bun tests/browser/history.ts [firefox|chromium]`.
import { deepEqual, equal, ok } from 'node:assert/strict';
import { Database } from 'bun:sqlite';
import type { Page } from 'playwright-core';
import * as Y from 'yjs';
import { addText, files, removeFile } from '../../src/lib/project.ts';
import { unzip } from '../../src/lib/zip.ts';
import { run, type App } from './app-server.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const kind = (page: Page) => page.context().browser()!.browserType().name();
const item = (page: Page, name: string | RegExp) => page.getByRole('menuitem', { name });
const button = (page: Page, name: string | RegExp) =>
	page.getByRole('button', { name, exact: typeof name === 'string' });
const dialog = (page: Page) => page.locator('[role=dialog], [role=alertdialog]').last();
const versions = (page: Page) => page.locator('[data-version]');
const json = (method: string, body: unknown = {}): RequestInit => ({
	method,
	body: JSON.stringify(body),
	headers: { 'content-type': 'application/json' }
});
const shot = async (page: Page, name: string) => {
	if (process.env.LOOK && kind(page) === 'firefox')
		await page.screenshot({ path: `${process.env.LOOK}/${name}.png` });
};
const settled = async (page: Page) => {
	await page.waitForSelector('[data-workspace] .cm-content');
	await page.evaluate(async () => {
		const ws = (document.querySelector('[data-workspace]') as any).workspace;
		const wait = () => new Promise((r) => setTimeout(r, 20));
		while (!ws.compiler) await wait();
		await ws.compiler.idle();
		while (ws.sync.status !== 'saved') await wait();
	});
};
/** The version is loaded and laid out. */
const looked = async (page: Page) => {
	await page.waitForSelector('[data-past] .cm-content');
	await page.evaluate(async () => {
		const past = (document.querySelector('[data-past]') as any).past;
		while (!past.compiler || past.seq !== past.wanted || !past.files.length)
			await new Promise((r) => setTimeout(r, 20));
		await past.compiler.idle();
	});
};
const all = async (app: App, id: string): Promise<Record<string, string>> => {
	const r = await app.as(`/api/doc/${id}/state`);
	const d = new Y.Doc();
	Y.applyUpdate(d, Uint8Array.fromBase64(((await r.json()) as { update: string }).update));
	return Object.fromEntries(files(d).map((f) => [f.path, f.text?.toString() ?? f.blob!]));
};
const becomes = async (app: App, id: string, want: Record<string, string>) => {
	let is = {};
	for (let i = 0; i < 100; i++) {
		is = await all(app, id);
		if (Bun.deepEquals(is, want)) return;
		await Bun.sleep(50);
	}
	deepEqual(is, want);
};
/** An edit by somebody, `ago` minutes before now. */
async function edit(app: App, id: string, user: string, ago: number, fn: (d: Y.Doc) => void) {
	const as = app.server.as(user);
	const { update } = (await (await as(`/api/doc/${id}/state`)).json()) as { update: string };
	const d = new Y.Doc();
	Y.applyUpdate(d, Uint8Array.fromBase64(update));
	const sv = Y.encodeStateVector(d);
	d.transact(() => fn(d));
	const send = () =>
		as(`/api/doc/${id}/updates`, {
			method: 'POST',
			body: Y.encodeStateAsUpdate(d, sv) as Uint8Array<ArrayBuffer>,
			headers: { 'content-type': 'application/octet-stream' }
		});
	let r = await send();
	// (another test has the database open for a moment, see `date`)
	for (let i = 0; !r.ok && i < 20; i++) {
		await Bun.sleep(20);
		r = await send();
	}
	const { seq } = (await r.json()) as { seq: number };
	date(app, id, seq, ago);
	return seq;
}
function date(app: App, id: string, seq: number, ago: number) {
	const db = new Database(`${app.server.dir}/wolframe.db`);
	db.run('PRAGMA busy_timeout = 3000');
	const at = new Date(Date.now() - ago * 60_000).toISOString();
	db.run('UPDATE updates SET at = ? WHERE doc = ? AND seq = ?', [at, id, seq]);
	db.close();
}
const text = (d: Y.Doc, path: string) => files(d).find((f) => f.path === path)!;
function swap(d: Y.Doc, path: string, from: string, to: string) {
	const t = text(d, path).text!;
	const at = t.toString().indexOf(from);
	t.delete(at, from.length);
	t.insert(at, to);
}

const DAY = 24 * 60;
const FIRST = {
	'main.typ':
		'= Heat\n\nHalving means many more steps, so think first.\n\n== Time steps\n\nIt is not clear yet.\n\nThe end.\n',
	'notes.typ': '= Notes\n\n- Ask first\n',
	'refs.bib': '% nothing'
};
const NOW = {
	'main.typ':
		'= Heat\n\nHalving means four times as many steps, so think first.\n\n== Choosing the step\n\nThe end.\n\nLast words.\n',
	'extra.typ': 'More',
	'refs.bib': '% nothing'
};
async function made(app: App, page: Page, title: string) {
	const id = await app.doc(FIRST, `${title} ${kind(page)}`);
	date(app, id, 1, 4 * DAY);
	await app.as(`/api/doc/${id}/member/ana`, json('PUT', { role: 'write' }));
	const middle = await edit(app, id, 'ana', 2 * DAY, (d) => {
		swap(d, 'main.typ', 'many more', 'four times as many');
		swap(d, 'main.typ', '== Time steps\n\nIt is not clear yet.\n', '== Choosing the step\n');
		removeFile(d, text(d, 'notes.typ').id);
	});
	await edit(app, id, 'markus', 60, (d) => {
		text(d, 'main.typ').text!.insert(text(d, 'main.typ').text!.length, '\nLast words.\n');
		addText(d, 'extra.typ', 'More');
	});
	deepEqual(await all(app, id), NOW);
	return { id, middle };
}

await run([
	[
		'looking at earlier versions: files, marks, pages, unchanged and deleted files',
		async (page, app) => {
			const { id, middle } = await made(app, page, 'Look');
			await page.goto(`${app.url}/d/${id}`);
			await settled(page);
			await button(page, 'More').click();
			await item(page, 'History').click();
			await looked(page);
			equal(await versions(page).count(), 3);
			await page.locator(`[data-version="${middle}"]`).getByText('ana').click();
			await looked(page);
			await page.getByText('changes by ana').waitFor();
			await page.locator('.cm-line del').getByText('more').first().waitFor();
			await page.locator('.cm-gone').getByText('It is not clear yet.').waitFor();
			// its pages, not today's
			const past = () =>
				page.evaluate(async () => {
					const p = (document.querySelector('[data-past]') as any).past;
					await p.compiler.idle();
					return [p.compiler.pages.length, await p.compiler.text('/main.typ')];
				});
			const [pages, core] = await past();
			equal(pages, 1);
			ok(!core.includes('Last words') && core.includes('Choosing'));
			await page.waitForTimeout(300);
			await shot(page, 'history');
			await page.emulateMedia({ colorScheme: 'dark' });
			await page.waitForTimeout(200);
			await shot(page, 'history-dark');
			await page.emulateMedia({ colorScheme: 'light' });

			await button(page, 'Next change').click();
			await button(page, /^notes.typ/).click();
			await page.getByRole('status').getByText('deleted by ana').waitFor();
			await page.locator('.cm-gone').getByText('Ask first').waitFor();
			await shot(page, 'history-deleted');
			await button(page, '1 unchanged file').click();
			await button(page, 'refs.bib').click();
			await page.getByText('unchanged in this version').waitFor();
			equal(await page.locator('.cm-content ins').count(), 0);

			// nothing can be typed here
			await page.locator('.cm-content').click();
			await page.keyboard.type('no');
			await page.waitForTimeout(200);
			deepEqual(await all(app, id), NOW);

			await page.setViewportSize({ width: 900, height: 900 });
			await button(page, 'Show versions').click();
			await page.waitForTimeout(100);
			await shot(page, 'history-narrow');
			await versions(page).last().getByRole('button').first().click();
			await looked(page);
			await button(page, /^refs.bib/).click();
			await versions(page).first().waitFor({ state: 'detached' });
			await button(page, 'Show versions').click();
			await page.keyboard.press('Escape');
			await versions(page).first().waitFor({ state: 'detached' });
			await page.getByRole('link', { name: 'Close' }).click();
			await settled(page);
		}
	],
	[
		'names: given, changed, only those, taken away',
		async (page, app) => {
			const { id, middle } = await made(app, page, 'Names');
			await page.goto(`${app.url}/d/${id}/history`);
			await looked(page);
			const v = page.locator(`[data-version="${middle}"]`);
			await v.hover();
			await v.getByRole('button', { name: /^More for/ }).click();
			await item(page, 'Name this version…').click();
			await page.getByLabel('Name of this version').fill('Handed in');
			await shot(page, 'history-name');
			await page.keyboard.press('Enter');
			await v.getByText('Handed in').waitFor();
			await button(page, 'Named only').click();
			equal(await versions(page).count(), 1);
			await v.hover();
			await button(page, 'More for Handed in').click();
			await shot(page, 'history-name-menu');
			await item(page, 'Rename').click();
			await page.getByLabel('Name of this version').fill('Sent');
			await page.keyboard.press('Enter');
			await v.getByText('Sent').waitFor();
			await v.hover();
			await button(page, 'More for Sent').click();
			await item(page, 'Remove the name').click();
			await page.getByText('No version has a name yet').waitFor();
			await button(page, 'Named only').click();
			equal(await versions(page).count(), 3);

			// without its name the one that is looked at belongs to the next one
			const after = await edit(app, id, 'markus', 59, (d) => swap(d, 'extra.typ', 'More', 'Less'));
			const name = (seq: number, init: RequestInit) =>
				app.as(`/api/doc/${id}/history/${seq}/name`, init);
			await name(after - 1, json('PUT', { name: 'Between' }));
			await page.reload();
			await looked(page);
			const between = page.locator(`[data-version="${after - 1}"]`);
			await between.getByRole('button').first().click();
			await looked(page);
			await between.hover();
			await button(page, 'More for Between').click();
			await item(page, 'Remove the name').click();
			await between.waitFor({ state: 'detached' });
			await page.locator(`[data-version="${after}"] > [aria-current=true]`).waitFor();
		}
	],
	[
		'one file back, undone; then everything, while somebody else writes',
		async (page, app) => {
			const { id, middle } = await made(app, page, 'Back');
			await page.goto(`${app.url}/d/${id}/history`);
			await looked(page);
			await page.locator(`[data-version="${middle}"]`).getByRole('button').first().click();
			await button(page, /^notes.typ/).click();
			await button(page, 'Bring this file back').click();
			await page.waitForURL(`**/d/${id}`);
			await page.getByText('notes.typ is back as it was before it was deleted').waitFor();
			await becomes(app, id, { ...NOW, 'notes.typ': FIRST['notes.typ'] });
			equal(
				await page.evaluate(
					() => (document.querySelector('[data-workspace]') as any).workspace.file.path
				),
				'notes.typ'
			);
			await shot(page, 'history-file-back');
			await button(page, 'Undo').click();
			await becomes(app, id, NOW);

			const context = await page
				.context()
				.browser()!
				.newContext({ viewport: { width: 1440, height: 900 } });
			page.once('close', () => void context.close().catch(() => {}));
			const ana = await context.newPage();
			await ana.goto(`${app.urlOf('ana')}/d/${id}`);
			await settled(ana);
			await page.goto(`${app.url}/d/${id}/history`);
			await looked(page);
			await versions(page).last().getByRole('button').first().click();
			await looked(page);
			await button(page, 'Bring this version back…').click();
			await dialog(page).getByText('ana has the document open').waitFor();
			await dialog(page).getByText('comes back').waitFor();
			await dialog(page).getByText('is removed').waitFor();
			await page.waitForTimeout(250);
			await shot(page, 'history-bring-back');
			await ana.locator('.cm-content').click();
			await ana.keyboard.press(`${mod}+Home`);
			await ana.keyboard.type('ANA ');
			await button(page, 'Bring back').click();
			await page.getByText(/^The version of .* is back$/).waitFor();
			await ana.keyboard.type('was here ');
			await settled(ana);
			for (let i = 0; i < 100; i++) {
				const now = await all(app, id);
				if (now['main.typ'].includes('was here') && now['notes.typ']) break;
				await Bun.sleep(50);
			}
			const now = await all(app, id);
			deepEqual(Object.keys(now), ['main.typ', 'notes.typ', 'refs.bib']);
			ok(now['main.typ'].includes('was here '));
			ok(now['main.typ'].endsWith(FIRST['main.typ'].slice(6)), now['main.typ']);

			// and that is in the history as well
			await page.goto(`${app.url}/d/${id}/history`);
			await looked(page);
			await page.getByText(/^Brought back from/).waitFor();
			await shot(page, 'history-brought');
		}
	],
	[
		'a version that loads slowly or not at all; going back without a connection',
		async (page, app) => {
			const { id, middle } = await made(app, page, 'Slow');
			await page.goto(`${app.url}/d/${id}/history`);
			await looked(page);
			await button(page, /^extra.typ/).click();
			// the file isn't in the version that is on its way (the one between is here already)
			let go = () => {};
			await page.route(`**/history/1`, async (r) => {
				await new Promise<void>((ok) => (go = ok));
				await r.fulfill({ status: 502, body: '' });
			});
			await page.locator(`[data-version="1"]`).getByRole('button').first().click();
			await page.getByRole('status').getByText('new, by markus').waitFor();
			await button(page, 'Bring this file back').click();
			await page.getByText('extra.typ is the same now').waitFor();
			deepEqual(await all(app, id), NOW);
			go();
			await page.getByText('This version can’t be loaded').waitFor();
			await page.getByText('new, by markus').waitFor();
			equal(await page.locator('[data-version] > [aria-current=true]').count(), 1);
			await page.unroute(`**/history/1`);
			await page.locator(`[data-version="${middle}"]`).getByRole('button').first().click();
			await looked(page);
			await button(page, /^notes.typ/).click();

			app.blocked.set(`${id}/state`, 502);
			app.blocked.set(`${id}/events`, 502);
			await button(page, 'Bring this file back').click();
			await page.waitForURL(`**/d/${id}`);
			await page.getByText("Not brought back, the server can't be reached").waitFor();
			await page.locator('.cm-content').click();
			await page.keyboard.type('typed meanwhile ');
			app.blocked.delete(`${id}/state`);
			app.blocked.delete(`${id}/events`);
			await page.evaluate(() => window.dispatchEvent(new Event('focus')));
			await settled(page);
			await page.waitForTimeout(200);
			const now = await all(app, id);
			ok(now['main.typ'].includes('typed meanwhile'));
			equal(now['notes.typ'], undefined);
		}
	],
	[
		'a version with errors has no pages; a new document no versions; readers no history',
		async (page, app) => {
			const id = await app.doc({ 'main.typ': 'Fine' }, `Errors ${kind(page)}`);
			date(app, id, 1, 3 * DAY);
			await edit(app, id, 'markus', DAY, (d) => text(d, 'main.typ').text!.insert(0, '#nothing '));
			await edit(app, id, 'markus', 30, (d) => text(d, 'main.typ').text!.delete(0, 9));
			await page.goto(`${app.url}/d/${id}/history`);
			await looked(page);
			await versions(page).nth(1).getByRole('button').first().click();
			await page.getByText('This version has errors, so there are no pages').waitFor();
			await page.getByText('unknown variable: nothing').waitFor();
			await shot(page, 'history-errors');
			await versions(page).last().getByRole('button').first().click();
			await page.getByText('1 / 1').waitFor();

			const fresh = await app.doc({ 'main.typ': '' }, 'Fresh');
			await page.goto(`${app.url}/d/${fresh}/history`);
			await page.getByText('No earlier versions yet').waitFor();
			await shot(page, 'history-none');

			await app.as(`/api/doc/${id}/member/rea`, json('PUT', { role: 'read' }));
			await page.goto(`${app.urlOf('rea')}/d/${id}/history`);
			await page.getByText('Only people who can write see the history').waitFor();
			await settled(page);
			await button(page, 'More').click();
			await item(page, 'Download as ZIP').waitFor();
			equal(await item(page, 'History').count(), 0);
			await page.goto(`${app.urlOf('eve')}/d/${id}/history`);
			await page.getByText("This document doesn't exist, or you have no access to it").waitFor();
		}
	],
	[
		'the archive: only for the admin group; search, download',
		async (page, app) => {
			const title = `Left behind ${kind(page)}`;
			const id = await app.doc({ 'main.typ': 'Text' }, title);
			await page.goto(app.urlOf('root'));
			await button(page, 'More').click();
			await item(page, 'All documents of everyone').click();
			const row = page.locator(`[data-archived="${id}"]`);
			await row.waitFor();
			await shot(page, 'admin');
			await page.getByLabel('Search titles and owners').fill(`markus behind ${kind(page)}`);
			equal(await page.locator('[data-archived]').count(), 1);
			const [file] = await Promise.all([
				page.waitForEvent('download'),
				button(page, `Download archive of ${title}`).click()
			]);
			equal(file.suggestedFilename(), `${title}.zip`);
			const bytes = await Bun.file(await file.path()).bytes();
			deepEqual(
				unzip(bytes).map((f) => f.path),
				['main.typ']
			);

			await page.goto(app.url);
			await button(page, 'More').click();
			await item(page, /Appearance/).waitFor();
			equal(await item(page, 'All documents of everyone').count(), 0);
			await page.goto(`${app.url}/admin`);
			await page.getByText("This page doesn't exist").waitFor();
		}
	],
	[
		'lowered to reader with unsent text; out of a team: who can’t open it any more',
		async (page, app) => {
			const id = await app.doc({ 'main.typ': 'a' }, `Lowered ${kind(page)}`);
			await app.as(`/api/doc/${id}/member/ben`, json('PUT', { role: 'write' }));
			await page.goto(`${app.urlOf('ben')}/d/${id}`);
			await settled(page);
			app.blocked.set(id, 502);
			await page.locator('.cm-content').click();
			await page.keyboard.type('mine');
			await app.as(`/api/doc/${id}/member/ben`, json('PUT', { role: 'read' }));
			app.blocked.delete(id);
			await dialog(page).getByText('You can only read this document now').waitFor();
			await shot(page, 'lowered');
			await button(page, 'Later').click();
			await page.getByText('You can only read now').waitFor();
			await button(page, 'Keep my changes…').waitFor();

			const k = kind(page);
			const t = await app.as('/api/team', json('POST', { name: `Out ${k}`, ns: `out-${k}` }));
			const { id: team } = (await t.json()) as { id: string };
			for (const u of ['ana', 'cleo'])
				await app.as(`/api/team/${team}/member/${u}`, json('PUT', { role: 'write' }));
			const made = await app.as('/api/doc', json('POST', { title: `Lab ${k}`, team }));
			ok(made.ok);
			await page.goto(`${app.url}/?team=${team}`);
			const tile = page.locator('[data-doc]', { hasText: `Lab ${k}` });
			await tile.hover();
			await button(page, `More for Lab ${k}`).click();
			await item(page, 'Move to…').click();
			await dialog(page).getByRole('option', { name: 'Documents' }).click();
			await dialog(page).getByText("ana and cleo can't open it any more.").waitFor();
			await dialog(page).getByText('It will belong to you alone.').waitFor();
			await shot(page, 'move-out');
		}
	]
]);
