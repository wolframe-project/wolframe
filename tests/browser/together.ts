// Several people at once: `bun tests/browser/together.ts [firefox|chromium]`.
import { deepEqual, equal, ok } from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { run, type App } from './app-server.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const item = (page: Page, name: string | RegExp) => page.getByRole('menuitem', { name });
const button = (page: Page, name: string | RegExp) =>
	page.getByRole('button', { name, exact: typeof name === 'string' });
const dialog = (page: Page) => page.locator('[role=dialog], [role=alertdialog]').last();
const tile = (page: Page, title: string) => page.locator('[data-doc]', { hasText: title });
const file = (page: Page, path: string) => page.locator(`[role=treeitem][data-path="${path}"]`);
const places = (page: Page) => page.getByRole('navigation', { name: 'Places' });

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
const says = async (page: Page, want: (text: string) => boolean) => {
	for (let i = 0; i < 250; i++) {
		if (want(await source(page))) return;
		await page.waitForTimeout(20);
	}
	throw new Error(`the text is ${JSON.stringify(await source(page))}`);
};
/** Another person's page, in a window of their own. */
const as = async (page: Page, app: App, user: string, path = '/') => {
	const context = await page
		.context()
		.browser()!
		.newContext({
			viewport: { width: 1440, height: 900 }
		});
	const p = await context.newPage();
	p.setDefaultTimeout(15_000);
	page.once('close', () => void context.close().catch(() => {}));
	await p.goto(app.urlOf(user) + path);
	return p;
};
const json = (method: string, body: unknown = {}): RequestInit => ({
	method,
	body: JSON.stringify(body),
	headers: { 'content-type': 'application/json' }
});
const share = (app: App, id: string, user: string, role: string) =>
	app.as(`/api/doc/${id}/member/${user}`, json('PUT', { role }));
/** Both browsers share one server. */
const kind = (page: Page) => page.context().browser()!.browserType().name();
const shot = async (page: Page, name: string) => {
	if (process.env.LOOK && kind(page) === 'firefox')
		await page.screenshot({ path: `${process.env.LOOK}/${name}.png` });
};
const team = async (app: App, page: Page, name: string) => {
	const ns = `${name.toLowerCase()}-${kind(page)}`;
	const r = await app.as('/api/team', json('POST', { name: `${name} ${kind(page)}`, ns }));
	return { id: ((await r.json()) as { id: string }).id, ns, name: `${name} ${kind(page)}` };
};
const TOML = (name: string) =>
	`[package]\nname = "${name}"\nversion = "1.0.0"\nentrypoint = "lib.typ"\n`;

await run([
	[
		'two people in one paragraph: names, cursors, dots, undo only of one’s own',
		async (page, app) => {
			const id = await app.doc({ 'main.typ': 'One two three', 'b/other.typ': 'Other' });
			await share(app, id, 'ana', 'write');
			await page.goto(`${app.url}/d/${id}`);
			await settled(page);
			const ana = await as(page, app, 'ana', `/d/${id}`);
			await settled(ana);
			await page.getByRole('group', { name: 'Here now: ana' }).waitFor();
			await ana.getByRole('group', { name: 'Here now: markus' }).waitFor();

			await page.locator('.cm-content').click();
			await page.keyboard.press(`${mod}+Home`);
			await page.keyboard.type('A ');
			await ana.locator('.cm-content').click();
			await ana.keyboard.press(`${mod}+End`);
			await ana.keyboard.type(' four');
			for (const p of [page, ana]) await says(p, (t) => t === 'A One two three four');
			const caret = page.locator('.cm-ySelectionCaret');
			await caret.waitFor();
			equal((await caret.textContent())!.replaceAll('\u2060', ''), 'ana');
			// hers stands at the end of the text (it arrives just after the text)
			await page.waitForFunction(() => {
				const at = document.querySelector('.cm-ySelectionCaret')?.getBoundingClientRect();
				const r = document.createRange();
				r.selectNodeContents(document.querySelector('.cm-line')!.firstChild!);
				return at && Math.abs(r.getBoundingClientRect().right - at.right) < 4;
			});
			await file(page, 'main.typ').getByLabel('Here: ana').waitFor();
			await shot(page, 'live');

			await page.keyboard.press(`${mod}+z`);
			for (const p of [page, ana]) await says(p, (t) => t === 'One two three four');

			// she goes to another file: the dot goes with her, also into a closed folder
			await file(ana, 'b/other.typ').click();
			await file(page, 'b/other.typ').getByLabel('Here: ana').waitFor();
			await caret.waitFor({ state: 'detached' });
			equal(await file(page, 'main.typ').getByLabel(/Here/).count(), 0);
			await file(page, 'b').click();
			await file(page, 'b').getByLabel('Here: ana').waitFor();
			await shot(page, 'dots');
			await ana.close();
			await page.getByRole('group', { name: /Here now/ }).waitFor({ state: 'detached' });
		}
	],
	[
		'sharing: suggestions, roles, a name nobody has used, taking somebody out while they write',
		async (page, app) => {
			const id = await app.doc({ 'main.typ': 'Text' }, `Shared ${kind(page)}`);
			await page.goto(`${app.url}/d/${id}`);
			await settled(page);
			const ben = await as(page, app, 'ben');
			await button(page, 'Share…').click();
			await dialog(page).getByText('Send them the link yourself').waitFor();
			await dialog(page).getByLabel('User name').fill('be');
			// something else happens meanwhile
			await app.as(`/api/doc/${id}`, json('PATCH', { title: `Shared ${kind(page)} ` }));
			await page.waitForTimeout(300);
			equal(await dialog(page).getByLabel('User name').inputValue(), 'be');
			await page.getByRole('option', { name: /ben/ }).click();
			await shot(page, 'share');
			await button(page, 'Add').click();
			await page.locator('[data-person=ben]').waitFor();
			await dialog(page).getByLabel('User name').fill('dora');
			await page.keyboard.press('Enter');
			await page
				.locator('[data-person=dora]')
				.getByText('Hasn’t signed in yet'.replace('’', "'"))
				.waitFor();
			await shot(page, 'share-people');

			// he finds it, and writes
			await places(ben).getByRole('link', { name: 'Shared with me' }).click();
			await ben.waitForURL('**/?shared');
			await ben.reload();
			await tile(ben, `Shared ${kind(page)}`)
				.getByText('markus')
				.waitFor();
			await shot(ben, 'shared-with-me');
			await tile(ben, `Shared ${kind(page)}`)
				.getByRole('link')
				.click();
			await settled(ben);
			await ben.locator('.cm-content').click();
			await ben.keyboard.press(`${mod}+End`);
			await ben.keyboard.type(' by Ben');
			await says(page, (t) => t === 'Text by Ben');

			// only reading from now on
			await button(page, 'Role of ben: Can write').click();
			await item(page, 'Can read').click();
			await ben.getByText('You can only read').waitFor();
			await ben.locator('.cm-content').click();
			await ben.keyboard.type('no');
			await ben.waitForTimeout(300);
			equal(await source(page), 'Text by Ben');
			await button(ben, 'Share…').click();
			await dialog(ben).getByText('Only markus can add or remove people').waitFor();
			await shot(ben, 'who');
			await dialog(ben).getByRole('button', { name: 'Done' }).click();

			await button(page, 'Role of ben: Can read').click();
			await item(page, 'Remove').click();
			await page.locator('[data-person=ben]').waitFor({ state: 'detached' });
			await ben.getByText('you no longer have access').waitFor();
			equal((await app.server.as('ben')(`/api/doc/${id}`)).status, 404);
		}
	],
	[
		'leaving a shared document',
		async (page, app) => {
			const id = await app.doc({ 'main.typ': 'Text' }, `Left ${kind(page)}`);
			await share(app, id, 'cleo', 'read');
			const cleo = await as(page, app, 'cleo', '/?shared');
			await tile(cleo, `Left ${kind(page)}`).hover();
			await button(cleo, `More for Left ${kind(page)}`).click();
			equal(await item(cleo, 'Rename').count(), 0);
			equal(await item(cleo, 'Delete').count(), 0);
			await item(cleo, 'Leave this document…').click();
			await dialog(cleo).getByRole('button', { name: 'Leave' }).click();
			await tile(cleo, `Left ${kind(page)}`).waitFor({ state: 'detached' });
			equal((await app.server.as('cleo')(`/api/doc/${id}`)).status, 404);
		}
	],
	[
		'a team: made, filled by hand and by dragging, its people, roles, trash, deleted',
		async (page, app) => {
			const [k, title] = [kind(page), `Into the team ${kind(page)}`];
			await app.server.as('wim')('/api/doc');
			await app.doc({ 'main.typ': 'Text' }, title);
			await app.doc({ 'main.typ': 'Text' }, `Dragged ${k}`);
			await page.goto(app.url);
			await button(page, 'New team…').click();
			await dialog(page).getByLabel('Name').fill('Markus');
			await button(page, 'Create').click();
			await dialog(page).getByText('@markus is taken').waitFor();
			await dialog(page).getByLabel('Name').fill(`Physics ${k}`);
			await dialog(page).getByLabel('Packages').fill(`physics-${k}`);
			await shot(page, 'new-team');
			await button(page, 'Create').click();
			await page.getByRole('heading', { name: `Nothing in Physics ${k} yet` }).waitFor();
			await shot(page, 'team-empty');

			await button(page, 'Move a document here…').click();
			await dialog(page).getByRole('option', { name: title }).click();
			await button(page, 'Move').click();
			await tile(page, title).waitFor();
			await places(page).getByRole('link', { name: 'Documents' }).click();
			await tile(page, `Dragged ${k}`)
				.getByRole('link')
				.dragTo(places(page).getByRole('link', { name: `Physics ${k}` }));
			await tile(page, `Dragged ${k}`).waitFor({ state: 'detached' });
			await places(page)
				.getByRole('link', { name: `Physics ${k}` })
				.click();
			await tile(page, `Dragged ${k}`).waitFor();

			await button(page, 'People…').click();
			await dialog(page).getByLabel('User name').fill('wim');
			await button(page, 'Add').click();
			await page.locator('[data-person=wim]').waitFor();
			await shot(page, 'team-people');
			// the last admin stays
			await button(page, 'Role of markus: Admin').click();
			await item(page, /^Can read/).click();
			await page.getByRole('alertdialog').getByText('You are the only admin').waitFor();
			await button(page, 'OK').click();
			await button(page, 'Done').click();
			await shot(page, 'team');

			const wim = await as(page, app, 'wim');
			await places(wim)
				.getByRole('link', { name: `Physics ${k}` })
				.click();
			await tile(wim, title).hover();
			await button(wim, `More for ${title}`).click();
			equal(await item(wim, 'Delete').count(), 0);
			await item(wim, /Move to…/).click();
			// only inside the team
			equal(await dialog(wim).getByRole('option').count(), 1);
			await button(wim, 'Cancel').click();
			await button(wim, 'New').click();
			await item(wim, 'Blank document').click();
			await settled(wim);
			await wim.getByRole('link', { name: `Physics ${k}` }).waitFor();

			// deleting needs an empty team
			await page.reload();
			await button(page, 'People…').click();
			await button(page, 'Rename, leave or delete the team').click();
			await item(page, 'Delete the team…').click();
			await page.getByRole('alertdialog').getByText('3 documents').waitFor();
		}
	],
	[
		'a released package stays; what belongs to a team moves out again',
		async (page, app) => {
			const t = await team(app, page, 'Movers');
			const id = await app.doc(
				{ 'typst.toml': TOML(`mv-${kind(page)}`), 'lib.typ': '#let x = 1' },
				`Kept ${kind(page)}`
			);
			await app.as(`/api/doc/${id}/release`, json('POST', { version: '1.0.0' }));
			await page.goto(app.url);
			await tile(page, `Kept ${kind(page)}`).hover();
			await button(page, `More for Kept ${kind(page)}`).click();
			await item(page, 'Move to…').click();
			await dialog(page).getByRole('option', { name: t.name }).click();
			await dialog(page).getByText('It will belong to the team').waitFor();
			await shot(page, 'move');
			await button(page, `Move to ${t.name}`).click();
			await dialog(page).getByText(`it would be called @${t.ns}/`).waitFor();
			await shot(page, 'move-released');
			await button(page, `Put a copy in ${t.name}`).click();
			await places(page).getByRole('link', { name: t.name }).click();
			const copy = `Kept ${kind(page)} (copy)`;
			await tile(page, copy).hover();
			await button(page, `More for ${copy}`).click();
			await item(page, 'Move to…').click();
			await dialog(page).getByRole('option', { name: 'Documents' }).click();
			await button(page, 'Move to Documents').click();
			await tile(page, copy).waitFor({ state: 'detached' });
		}
	],
	[
		'a package for a team: used there, then restricted, and still working where it was used',
		async (page, app) => {
			const [k, t] = [kind(page), await team(app, page, 'Users')];
			await app.as(`/api/team/${t.id}/member/zoe`, json('PUT', { role: 'write' }));
			const name = `tool-${k}`;
			const id = await app.doc({
				'typst.toml': TOML(name),
				'lib.typ': '#let hi = [Hello]',
				'main.typ': 'x'
			});
			await page.goto(`${app.url}/d/${id}`);
			await settled(page);
			await button(page, 'Release…').click();
			await dialog(page).getByText('Can be used in').waitFor();
			await button(page, 'Where it can be used').click();
			await shot(page, 'reach');
			await item(page, /Chosen teams' documents/).click();
			const box = dialog(page).getByRole('checkbox', { name: t.name });
			if (!(await box.isChecked())) await box.locator('..').click();
			await shot(page, 'reach-teams');
			await button(page, 'Release 1.0.0').click();
			await dialog(page).getByText(`${name} 1.0.0 is released`).waitFor();

			const zoe = await as(page, app, 'zoe', `/?team=${t.id}`);
			await button(zoe, 'Blank document').first().click();
			await settled(zoe);
			await zoe.locator('.cm-content').click();
			await zoe.keyboard.insertText(`#import "@markus/${name}:1.0.0": hi\n#hi`);
			await settled(zoe);
			deepEqual(await problems(zoe), []);

			// not before it is known who is left out
			app.blocked.set(`${id}/package/effect?who=own`, 502);
			await button(page, 'Where it can be used').click();
			await item(page, /^My documents/).click();
			await page.waitForTimeout(400);
			ok(await button(page, 'Allow only my documents').isDisabled());
			app.blocked.delete(`${id}/package/effect?who=own`);
			await dialog(page).getByText('1 document outside uses it').waitFor();
			await dialog(page).getByRole('link', { name: 'Untitled' }).waitFor();
			await shot(page, 'narrow');
			await button(page, 'Allow only my documents').click();
			await dialog(page).getByText('already keep it').waitFor();
			// also in a browser that never had it
			const used = zoe.url().split('/d/')[1];
			const fresh = await as(page, app, 'zoe', `/d/${used}`);
			await settled(fresh);
			deepEqual(await problems(fresh), []);
			// not in another one
			const made = await app.server.as('zoe')('/api/doc', json('POST', { team: t.id }));
			await zoe.goto(`${app.urlOf('zoe')}/d/${((await made.json()) as { id: string }).id}`);
			await settled(zoe);
			await zoe.locator('.cm-content').click();
			await zoe.keyboard.insertText(`#import "@markus/${name}:1.0.0": hi`);
			await settled(zoe);
			equal((await problems(zoe)).length, 1);
		}
	]
]);
