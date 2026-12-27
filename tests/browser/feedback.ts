// Feedback, the admins' list, help and tour: `bun tests/browser/feedback.ts [firefox|chromium]`.
// With LOOK=<folder> also pictures of the states, in both themes.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { pack } from '../../src/lib/report.ts';
import { zip } from '../../src/lib/zip.ts';
import { run, type App } from './app-server.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const kind = (page: Page) => page.context().browser()!.browserType().name();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Send feedback' });
const message = (page: Page) => page.getByLabel('Your message');
const help = (page: Page) => page.getByRole('complementary', { name: 'Help' });
const offer = (page: Page) => page.getByText('New here?');
const says = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]', { hasText: text }).first();

const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
	'base64'
);
const BROKEN = {
	'main.typ': '= Heat\n#include "ch2.typ"',
	'ch2.typ': 'SECRET words\n\n$ nabla^2 u kin $\n'
};

/** People of their own for each test: only ten messages in an hour are taken from one. */
const person = (page: Page, name: string) => `${name}-${kind(page)}`;
const json = (method: string, body: unknown = {}): RequestInit => ({
	method,
	body: JSON.stringify(body),
	headers: { 'content-type': 'application/json' }
});
/** A document of theirs, opened. */
async function editor(page: Page, app: App, user: string, files: Record<string, string> = BROKEN) {
	const as = app.server.as(user);
	const bytes = zip(
		Object.entries(files).map(([path, s]) => ({ path, bytes: new TextEncoder().encode(s) }))
	);
	const r = await as('/api/import?title=Heat', {
		method: 'POST',
		body: bytes as Uint8Array<ArrayBuffer>,
		headers: { 'content-type': 'application/octet-stream' }
	});
	const { id } = (await r.json()) as { id: string };
	await page.goto(`${app.urlOf(user)}/d/${id}`);
	await settled(page);
	return id;
}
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
/** What a list of "what is sent along" says. */
const along = (page: Page) =>
	page.evaluate(() => {
		const at = document.querySelector('dl')!;
		const names = [...at.querySelectorAll('dt')].map((e) => e.textContent!);
		const rows = Object.fromEntries(
			[...at.querySelectorAll('dd')].map((e, i) => [names[i], e.textContent!])
		);
		return { rows, all: at.parentElement!.textContent!.replace(/\s+/g, ' ').trim() };
	});
/** Opens the dialog, writes, shows what is sent along, and sends. */
async function send(page: Page, text: string, { tick = false } = {}) {
	await button(page, 'Send feedback').click();
	await message(page).fill(text);
	if (tick) {
		await page.getByRole('checkbox').check();
		await dialog(page).getByRole('button', { name: 'Send', exact: true }).waitFor();
		await page.waitForFunction(() => !document.querySelector('[role=dialog] button[disabled]'));
	}
	await button(page, 'What is sent along').click();
	const shown = await along(page);
	await button(page, 'Send').click();
	await says(page, 'Thank you, the admins can see it now').waitFor();
	await dialog(page).waitFor({ state: 'detached' });
	return shown;
}
/** The admins' page, in a window of its own. */
async function admin(page: Page, app: App) {
	const context = await page
		.context()
		.browser()!
		.newContext({ viewport: { width: 1440, height: 900 } });
	const p = await context.newPage();
	p.setDefaultTimeout(15_000);
	page.once('close', () => void context.close().catch(() => {}));
	await p.goto(`${app.urlOf('root')}/admin/feedback`);
	await p.locator('[data-report]').first().waitFor();
	return p;
}
const report = (page: Page, text: string) => page.locator('[data-report]', { hasText: text });
async function read(p: Page, text: string) {
	await report(p, text).click();
	await p.getByRole('main').getByText(text).waitFor();
	return along(p);
}
const shot = async (page: Page, name: string) => {
	if (!process.env.LOOK || kind(page) !== 'firefox') return;
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.waitForTimeout(300);
		await page.screenshot({ path: `${process.env.LOOK}/${name}-${scheme}.png` });
	}
	await page.emulateMedia({ colorScheme: 'light' });
};

await run([
	[
		'feedback: from every page, and the admins see exactly what the dialog showed',
		async (page, app) => {
			const user = person(page, 'ina');
			const url = app.urlOf(user);
			const seen: [string, Awaited<ReturnType<typeof along>>][] = [];
			const from = async (what: string) => {
				const text = `${what} ${user}`;
				seen.push([text, await send(page, text)]);
			};
			await page.goto(url);
			await button(page, 'New').waitFor();
			await from('documents');
			await page.goto(`${url}/nowhere`);
			await page.getByText("This page doesn't exist").waitFor();
			await shot(page, 'error');
			await from('error page');
			const id = await editor(page, app, user);
			await from('editor');
			await page.goto(`${url}/d/${id}/history`);
			await page.getByText('No earlier versions yet').waitFor();
			await from('history');

			const p = await admin(page, app);
			for (const [text, shown] of seen) deepEqual(await read(p, text), shown);
			const rows = Object.fromEntries(seen.map(([t, s]) => [t.replace(` ${user}`, ''), s.rows]));
			equal(rows.documents.Page, 'Documents, /');
			match(rows['error page'].Error, /^404/);
			equal(rows.editor.Page, `Editor, /d/${id}`);
			equal(rows.editor.Document, '“Heat”, can write');
			match(rows.editor.Open, /^main\.typ, line 1$/);
			match(rows.history.Page, /^History/);
			// the lines with errors, and nothing else of the text
			const { all } = seen[2][1];
			ok(all.includes('unknown variable: kin ch2.typ, line 3 $ nabla^2 u kin $'), all);
			ok(!all.includes('SECRET'), all);
			equal(await button(p, 'Download the copy').count(), 0);
			// … and from the page of the admins itself
			await send(p, `admin ${user}`);
		}
	],
	[
		'feedback: with a copy that shows the same error, and a picture',
		async (page, app) => {
			const user = person(page, 'udo');
			await editor(page, app, user);
			const text = `copy ${user}`;
			await button(page, 'Send feedback').click();
			equal(await page.getByRole('checkbox').isChecked(), false);
			await page.getByText('Highly recommended').waitFor();
			await shot(page, 'dialog');
			// a picture from the clipboard; one that only says it is one isn't taken
			const paste = (bytes: number[]) =>
				page.evaluate((bytes) => {
					const data = new DataTransfer();
					data.items.add(new File([new Uint8Array(bytes)], 'x.png', { type: 'image/png' }));
					const e = new Event('paste', { bubbles: true, cancelable: true });
					Object.defineProperty(e, 'clipboardData', { value: data });
					document.activeElement!.dispatchEvent(e);
				}, bytes);
			await paste([1, 2, 3]);
			await says(page, 'Only PNG, JPEG and WebP').waitFor();
			await paste([...PNG]);
			await button(page, 'Remove the picture').click();
			await page.getByLabel('Picture', { exact: true }).setInputFiles({
				name: 'x.png',
				mimeType: 'image/png',
				buffer: PNG
			});
			await button(page, 'Remove the picture').waitFor();
			await page.keyboard.press('Escape'); // by mistake: all of it is still there
			await dialog(page).waitFor({ state: 'detached' });
			const shown = await send(page, text, { tick: true });
			match(shown.rows.Copy, /^All 2 files of the document, \d+ KB$/);
			equal(await dialog(page).count(), 0);

			const p = await admin(page, app);
			deepEqual(await read(p, text), shown);
			equal(
				await p.getByRole('img', { name: /Sent along/ }).evaluate((i: any) => i.naturalWidth),
				1
			);
			await shot(p, 'admin');
			const [file] = await Promise.all([
				p.waitForEvent('download'),
				button(p, 'Download the copy').click()
			]);
			const body = await Bun.file(await file.path()).bytes();
			const made = (await (
				await app.server.as('root')('/api/import?title=Copy', {
					method: 'POST',
					body,
					headers: { 'content-type': 'application/octet-stream' }
				})
			).json()) as { id: string };
			await p.goto(`${app.urlOf('root')}/d/${made.id}`);
			await settled(p);
			await p.getByText('unknown variable: kin').first().waitFor();
		}
	],
	[
		'feedback: nothing is lost when it can’t be sent',
		async (page, app) => {
			const user = person(page, 'eva');
			await editor(page, app, user);
			let status = 401;
			await page.route('**/api/feedback', (r) => r.fulfill({ status, body: '{}' }));
			await button(page, 'Send feedback').click();
			await button(page, 'Idea').click();
			await message(page).fill(`kept ${user}`);
			await button(page, 'Send').click();
			await page.getByRole('alert').getByText('You are signed out').waitFor();
			await button(page, 'Sign in').waitFor();
			await shot(page, 'failed');
			status = 502;
			await button(page, 'Try again').click();
			await page.getByRole('alert').getByText('(502)').waitFor();
			await page.reload();
			await settled(page);
			await button(page, 'Send feedback').click();
			equal(await message(page).inputValue(), `kept ${user}`);
			equal(await button(page, 'Idea').getAttribute('aria-pressed'), 'true');
			// too large for a copy: it says so, and goes without
			await page.evaluate(() => {
				const ws = (document.querySelector('[data-workspace]') as any).workspace;
				ws.zip = async () => ({
					bytes: new Uint8Array(50 * 2 ** 20 + 1),
					missing: [],
					packages: []
				});
			});
			await page.getByRole('checkbox').click();
			await page.getByText('it is larger than 50 MB').waitFor();
			equal(await page.getByRole('checkbox').isChecked(), false);
			equal(await page.getByRole('checkbox').isDisabled(), true);
			await shot(page, 'too-big');
			await page.unroute('**/api/feedback');
			await button(page, 'Send').click();
			await says(page, 'Thank you').waitFor();
			await button(page, 'Send feedback').click();
			equal(await message(page).inputValue(), '');
			const p = await admin(page, app);
			await read(p, `kept ${user}`);
			equal(await button(p, 'Download the copy').count(), 0);
		}
	],
	[
		'feedback: a picture dropped on the dialog doesn’t reach the page behind it',
		async (page, app) => {
			await page.goto(app.urlOf(person(page, 'pit')));
			await button(page, 'New').waitFor();
			await button(page, 'Send feedback').click();
			equal(await page.getByRole('checkbox').count(), 0);
			const kept = await message(page).evaluate(
				(field, bytes) => {
					let behind = 0;
					window.addEventListener('drop', () => behind++);
					const dataTransfer = new DataTransfer();
					dataTransfer.items.add(new File([new Uint8Array(bytes)], 'x.png'));
					for (const type of ['dragover', 'drop'])
						field.dispatchEvent(
							new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer })
						);
					return behind;
				},
				[...PNG]
			);
			equal(kept, 0);
			await button(page, 'Remove the picture').waitFor();
		}
	],
	[
		'admins: new, read, done, open again, deleted; nobody else',
		async (page, app) => {
			const user = person(page, 'leo');
			await page.goto(app.urlOf(user));
			await button(page, 'New').waitFor();
			const [a, b] = [`first ${user}`, `second ${user} <b>bold</b>`];
			await send(page, a);
			await send(page, b);
			await page.getByRole('button', { name: 'More' }).click();
			equal(await page.getByRole('menuitem', { name: 'Feedback' }).count(), 0);
			await page.goto(`${app.urlOf(user)}/admin/feedback`);
			await says(page, "This page doesn't exist").waitFor();

			const p = await admin(page, app);
			// (the pages of the other tests may have opened these meanwhile)
			for (let i = 0; i < 3; i++)
				await app.server.as(person(page, 'lea'))('/api/feedback', {
					method: 'POST',
					body: pack({
						kind: 'Other',
						text: `more ${i}`,
						context: { rows: [['Page', 'Documents, /']], faults: [], trail: [] }
					}),
					headers: { 'content-type': 'application/octet-stream' }
				});
			await p.route('**/api/admin/feedback', async (r) => {
				const answer = await r.fetch();
				const all = (await answer.json()) as { text: string; seen: boolean }[];
				await r.fulfill({ json: all.map((x) => (x.text === a ? { ...x, seen: false } : x)) });
			});
			await p.goto(app.urlOf('root'));
			await p.getByRole('button', { name: 'More, new feedback' }).click();
			await shot(p, 'admin-menu');
			await p.getByRole('menuitem', { name: /Feedback \d+ new/ }).click();
			await p.getByLabel('Search text and people').fill(user);
			equal(await p.locator('[data-report]').count(), 2);
			equal(await report(p, a).getByText('New').count(), 1);
			await read(p, a);
			await report(p, a).getByText('New').waitFor({ state: 'detached' });
			await read(p, b);
			if (kind(page) === 'chromium') {
				await p.context().grantPermissions(['clipboard-read', 'clipboard-write']);
				await button(p, 'Copy as text').click();
				await says(p, 'Copied').waitFor();
				const text = await p.evaluate(() => navigator.clipboard.readText());
				ok(text.includes(`# Problem from ${user}`) && text.includes('- Page: Documents, /'), text);
			}
			await button(p, 'Done').last().click();
			await report(p, b).waitFor({ state: 'detached' });
			await p.getByRole('main').getByText(a).waitFor(); // the next one takes its place
			await p.getByRole('group', { name: 'Which' }).getByRole('button', { name: /^Done/ }).click();
			await read(p, b);
			await p.getByText(/^Done on .* by root/).waitFor();
			await shot(p, 'admin-done');
			await button(p, 'Open again').click();
			await report(p, b).waitFor({ state: 'detached' });
			await p.getByRole('group', { name: 'Which' }).getByRole('button', { name: /^Open/ }).click();
			await read(p, b);
			await button(p, 'Delete…').click();
			await button(p, 'Delete').click();
			await report(p, b).waitFor({ state: 'detached' });
			equal(await p.locator('[data-report]').count(), 1);
		}
	],
	[
		'help: by F1 and the button, found by other words, open while writing',
		async (page, app) => {
			await editor(page, app, person(page, 'mia'), { 'main.typ': 'text' });
			await page.locator('.cm-content').click();
			await page.keyboard.press('F1');
			await help(page).waitFor();
			await shot(page, 'help');
			await page.keyboard.type('multicursor');
			await help(page).getByText('One more cursor at the same word').waitFor();
			await shot(page, 'help-search');
			await page.keyboard.press('Escape');
			equal(await page.getByLabel('Search the help').inputValue(), '');
			await page.keyboard.type('xylophone');
			await help(page).getByText('Nothing about that').waitFor();
			// writing goes on beside it, and Escape there is the editor's
			await page.locator('.cm-content').click();
			await page.keyboard.press('End');
			await page.keyboard.type(' more');
			await page.keyboard.press('Escape');
			equal(await source(page), 'text more');
			equal(await help(page).count(), 1);
			await page.keyboard.press('F1');
			equal(await help(page).count(), 0);
			await page.keyboard.type('!');
			equal(await source(page), 'text more!');
			await button(page, 'Help').click();
			await help(page).getByRole('button', { name: 'Send feedback…' }).click();
			await message(page).waitFor();
			await page.keyboard.press('F1'); // not under a dialog
			await page.keyboard.press('Escape');
			await dialog(page).waitFor({ state: 'detached' });
			equal(await help(page).count(), 1);
			await page.setViewportSize({ width: 900, height: 900 });
			await page.waitForFunction(
				() => document.querySelector('aside')!.getBoundingClientRect().width === 900
			);
			await shot(page, 'help-narrow');
			await button(page, 'Close help').click();
			await page.keyboard.press(`${mod}+p`);
			await page.getByRole('combobox', { name: 'File, heading or command' }).waitFor();
			await page.keyboard.type('send feedb');
			await page.keyboard.press('Enter');
			await message(page).waitFor();
		}
	],
	[
		'tour: offered once, by keyboard, wide and narrow, and changes nothing',
		async (page, app) => {
			const user = person(page, 'tom');
			// somebody who is really new
			await page.context().addInitScript(() => {
				if (localStorage['wolframe:prefs'] === '{"toured":true}')
					localStorage['wolframe:prefs'] = '{}';
			});
			const id = await editor(page, app, user, { 'main.typ': '= One\ntext', 'b.typ': '' });
			await offer(page).waitFor();
			await shot(page, 'offer');
			// it doesn't take the focus, and writing goes on
			await page.locator('.cm-content').click();
			await page.keyboard.press(`${mod}+a`);
			await page.keyboard.type('= Two');
			equal(await source(page), '= Two');
			await button(page, 'Show me around').click();
			const titles: string[] = [];
			const title = () => page.getByRole('dialog').getByRole('heading').textContent();
			for (let i = 1; ; i++) {
				await page.getByText(`${i} of 7`).waitFor();
				titles.push((await title())!);
				const card = (await page.getByRole('dialog').boundingBox())!;
				ok(card.x >= 0 && card.x + card.width <= 1440, `${i}: ${JSON.stringify(card)}`);
				ok(card.y >= 0 && card.y + card.height <= 900, `${i}: ${JSON.stringify(card)}`);
				await shot(page, `tour-${i}`);
				if (i === 7) break;
				await page.keyboard.press('Enter');
			}
			equal(titles[0], 'Files and tabs');
			equal(new Set(titles).size, 7);
			await page.keyboard.press('ArrowLeft');
			await page.getByText('6 of 7').waitFor();
			await page.keyboard.press('Escape');
			await page.getByRole('dialog').waitFor({ state: 'detached' });
			// the focus is where it was before
			await page.keyboard.type('!');
			equal(await source(page), '= Two!');
			await settled(page);
			await page.reload();
			await settled(page);
			equal(await offer(page).count(), 0);

			// a narrow window has no list of files and no outline: neither is spoken of
			await page.setViewportSize({ width: 900, height: 700 });
			await button(page, 'Help').click();
			await page.getByRole('button', { name: /^Show me around/ }).click();
			equal(await title(), 'Here you write');
			for (let i = 1; i <= 5; i++) {
				await page.getByText(`${i} of 5`).waitFor();
				const card = (await page.getByRole('dialog').boundingBox())!;
				ok(card.x >= 0 && card.x + card.width <= 900, `${i}: ${JSON.stringify(card)}`);
				await page.keyboard.press('Enter');
			}
			await page.getByRole('dialog').waitFor({ state: 'detached' });

			// who can only read hears nothing about writing
			const reader = person(page, 'ria');
			await app.server.as(reader)('/api/doc');
			await app.server.as(user)(`/api/doc/${id}/member/${reader}`, json('PUT', { role: 'read' }));
			await page.setViewportSize({ width: 1440, height: 900 });
			await page.goto(`${app.urlOf(reader)}/d/${id}`);
			await offer(page).waitFor();
			await page.locator('.cm-content').click();
			await button(page, 'No thanks').click();
			ok(await page.evaluate(() => !!document.activeElement?.closest('.cm-editor')));
			await offer(page).waitFor({ state: 'detached' });
			await button(page, 'Help').click();
			equal(await help(page).getByText('Bold and italic').count(), 0);
			await shot(page, 'help-reader');
			await page.getByRole('button', { name: /^Show me around/ }).click();
			await button(page, 'Next').click();
			await page.getByText('What the pages are made of').waitFor();
		}
	],
	[
		'sending: nothing can be added or lost meanwhile, and Cancel stops it',
		async (page, app) => {
			await page.goto(app.urlOf(person(page, 'ben')));
			await button(page, 'New').waitFor();
			let go = () => {};
			let asked = 0;
			await page.route('**/api/feedback', async (r) => {
				asked++;
				await new Promise<void>((ok) => (go = ok));
				await r.fulfill({ status: 502, body: '{}' }).catch(() => {});
			});
			const sending = page.getByRole('button', { name: 'Sending…' });
			await button(page, 'Send feedback').click();
			await message(page).fill('first');
			await button(page, 'Send').click();
			await sending.waitFor();
			await message(page).focus();
			await page.keyboard.type(' second');
			equal(await message(page).inputValue(), 'first');
			equal(await button(page, 'Idea').isDisabled(), true);
			equal(await button(page, 'Add a picture…').isDisabled(), true);
			await sending.click({ force: true });
			await page.keyboard.press('Escape'); // not by mistake
			equal(await dialog(page).count(), 1);
			go();
			await page.getByRole('alert').waitFor();
			equal(asked, 1);
			await button(page, 'Try again').click();
			await sending.waitFor();
			await button(page, 'Cancel').click();
			await dialog(page).waitFor({ state: 'detached' });
			go();
			await page.unroute('**/api/feedback');
			await button(page, 'Send feedback').click();
			equal(await message(page).inputValue(), 'first');
			equal(await says(page, 'Thank you').count(), 0);

			// cells copied from a spreadsheet are text and a picture of it
			const taken = await message(page).evaluate(
				(field, bytes) => {
					const data = new DataTransfer();
					data.setData('text/plain', 'a cell');
					data.items.add(new File([new Uint8Array(bytes)], 'x.png', { type: 'image/png' }));
					const e = new Event('paste', { bubbles: true, cancelable: true });
					Object.defineProperty(e, 'clipboardData', { value: data });
					field.dispatchEvent(e);
					return e.defaultPrevented;
				},
				[...PNG]
			);
			equal(taken, false);

			// the next one to sign in here doesn't see it
			await page.route('http://auth.test/**', (r) =>
				r.fulfill({ body: 'bye', contentType: 'text/html' })
			);
			await page.keyboard.press('Escape');
			await page.getByRole('button', { name: 'More' }).click();
			await page.getByRole('menuitem', { name: /^Sign out/ }).click();
			await page.getByText('bye').waitFor();
			await page.goto(app.urlOf(person(page, 'ben')));
			await button(page, 'Send feedback').click();
			equal(await message(page).inputValue(), '');
		}
	],
	[
		'the copy names the packages in it; a copy that fails, failed requests',
		async (page, app) => {
			const [owner, user] = [person(page, 'pia'), person(page, 'max')];
			await editor(page, app, owner, {
				'typst.toml': '[package]\nname = "sheet"\nversion = "0.1.0"\nentrypoint = "lib.typ"\n',
				'lib.typ': '#let x = 1'
			});
			const pack = page.url().split('/').at(-1);
			await app.server.as(user)('/api/doc');
			await app.server.as(owner)(`/api/doc/${pack}/member/${user}`, json('PUT', { role: 'read' }));
			const spec = `@${owner}/sheet:0.1.0`;
			await editor(page, app, user, { 'main.typ': `#import "${spec}": x\n#x` });
			await page.evaluate(() => {
				const ws = (document.querySelector('[data-workspace]') as any).workspace;
				const zip = ws.zip.bind(ws);
				let first = true;
				ws.zip = async (all: boolean) => {
					if (!first) return zip(all);
					first = false;
					throw new Error('no picture');
				};
			});
			await page.route('**/packages/preview/**', (r) => r.fulfill({ status: 502, body: '' }));
			await page.locator('.cm-content').click();
			await page.keyboard.press(`${mod}+End`);
			await page.keyboard.type('\n#import "@preview/nothing:1.0.0"');
			await page
				.getByText(/preview\/nothing/)
				.nth(1)
				.waitFor();
			await settled(page);
			await button(page, 'Send feedback').click();
			await page.getByRole('checkbox').click();
			await page.getByRole('alert').getByText("The copy can't be made: no picture").waitFor();
			equal(await page.getByRole('checkbox').isChecked(), false);
			await button(page, 'What is sent along').click();
			await page.getByRole('checkbox').click();
			await page.locator('dt', { hasText: 'Copy' }).waitFor();
			equal(await page.getByRole('alert').count(), 0);
			const { rows, all } = await along(page);
			match(
				rows.Copy,
				new RegExp(`^All 1 file of the document and the packages it uses \\(${spec}\\)`)
			);
			ok(/GET \/packages\/preview\/nothing-1\.0\.0\.tar\.gz 502/.test(all), all);
		}
	],
	[
		'help: F1 twice leaves everybody where they were, also in a table',
		async (page, app) => {
			const text = '#table(columns: 2, [a], [b], [c], [d])\nend';
			await editor(page, app, person(page, 'kai'), { 'main.typ': text });
			await page.locator('.cm-content').click();
			await page.keyboard.press(`${mod}+Home`);
			await page.keyboard.press('ArrowRight');
			await page.evaluate(() =>
				(document.querySelector('[data-workspace]') as any).workspace.editTable(10)
			);
			await page.getByLabel('Cells of the table').waitFor();
			await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA');
			await page.keyboard.press('F1');
			await help(page).waitFor();
			await page.keyboard.press('F1');
			await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA');
			await page.keyboard.press('Escape');
			await page.getByLabel('Cells of the table').waitFor({ state: 'detached' });
			equal(await source(page), text);
			// not under a menu, and once however long it is held
			await page.locator('[data-tour=more]').click();
			await page.getByRole('menu').waitFor();
			await page.keyboard.press('F1');
			equal(await help(page).count(), 0);
			await page.keyboard.press('Escape');
			await page.getByRole('menu').waitFor({ state: 'detached' });
			await page.keyboard.down('F1');
			await page.keyboard.down('F1');
			await page.keyboard.up('F1');
			equal(await help(page).count(), 1);
		}
	]
]);
