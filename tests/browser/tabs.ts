// Tabs, quick open and the preview that follows: `bun tests/browser/tabs.ts [firefox|chromium]`.
// With SHOTS=<folder> also pictures of the new states, in both themes.
import { equal, ok } from 'node:assert/strict';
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
async function open(page: Page, app: App, id: string, url = app.url) {
	await page.goto(`${url}/d/${id}`);
	await page.waitForSelector('.cm-content');
	await idle(page);
}
/** `main.typ | (lib.typ) *ch.typ`: a preview in brackets, the open one with a star. */
const tabs = (page: Page) =>
	page.getByRole('tab').evaluateAll((all) =>
		all
			.map((t) => {
				const name = t.querySelector('span')!;
				const text = [name.textContent, t.querySelector('small')?.textContent]
					.filter(Boolean)
					.join('@');
				const shown = name.className.includes('italic') ? `(${text})` : text;
				return (t.getAttribute('aria-selected') === 'true' ? '*' : '') + shown;
			})
			.join(' ')
	);
const file = (page: Page, path: string) => page.locator(`[role=treeitem][data-path="${path}"]`);
const source = (page: Page) =>
	page.evaluate(
		() =>
			(document.querySelector('[data-workspace]') as any).workspace.file.text.toString() as string
	);
const shot = async (page: Page, name: string) => {
	if (!process.env.SHOTS) return;
	const kind = page.context().browser()!.browserType().name();
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.waitForTimeout(250);
		await page.screenshot({ path: `${process.env.SHOTS}/${kind}-${name}-${scheme}.png` });
	}
	await page.emulateMedia({ colorScheme: 'light' });
};
const FILES = {
	'main.typ': '#include "ch1.typ"\n#include "chapters/bounds.typ"',
	'ch1.typ': '= Heat\n== Boundary values\ntext',
	'lib.typ': '#let a = 1',
	'refs.bib': '',
	'chapters/bounds.typ': '= Other *boundaries*',
	'chapters/main.typ': 'x'
};

await run([
	[
		'tabs: looking, keeping, closing, and after a reload',
		async (page, app) => {
			await open(page, app, await app.doc(FILES));
			equal(await tabs(page), '*main.typ');
			await file(page, 'ch1.typ').click();
			equal(await tabs(page), 'main.typ *(ch1.typ)');
			await file(page, 'lib.typ').click();
			equal(await tabs(page), 'main.typ *(lib.typ)');
			await page.waitForFunction(
				() => document.querySelector('.cm-content')?.textContent === '#let a = 1'
			);
			await page.locator('.cm-content').click();
			await page.keyboard.type('2');
			equal(await tabs(page), 'main.typ *lib.typ');
			await file(page, 'ch1.typ').dblclick();
			await file(page, 'chapters/main.typ').click();
			equal(await tabs(page), 'main.typ lib.typ ch1.typ *(main.typ@chapters)');
			await page.getByRole('button', { name: 'Close ch1.typ' }).click();
			equal(await tabs(page), 'main.typ lib.typ *(main.typ@chapters)');
			await page.getByRole('button', { name: 'Close chapters/main.typ' }).click();
			// the one used last
			equal(await tabs(page), 'main.typ *lib.typ');
			await page.getByRole('tab', { name: 'main.typ' }).click({ button: 'middle' });
			equal(await tabs(page), '*lib.typ');
			await page.getByRole('tab', { name: 'lib.typ' }).click({ button: 'middle' });
			equal(await tabs(page), '*lib.typ');
			await file(page, 'ch1.typ').dblclick();
			await page.reload();
			await page.waitForSelector('.cm-content');
			await idle(page);
			equal(await tabs(page), 'lib.typ ch1.typ *(main.typ)');
		}
	],
	[
		'tabs: renamed, deleted and sorted; the keyboard',
		async (page, app) => {
			await open(page, app, await app.doc(FILES));
			await file(page, 'lib.typ').dblclick();
			await file(page, 'ch1.typ').dblclick();
			await page.evaluate(() => {
				const ws = (document.querySelector('[data-workspace]') as any).workspace;
				const id = ws.files.find((f: any) => f.path === 'lib.typ').id;
				ws.sync.doc.getMap('files').get(id).set('path', 'new.typ');
			});
			equal(await tabs(page), 'main.typ new.typ *ch1.typ');
			const at = async (name: string) => (await page.getByRole('tab', { name }).boundingBox())!;
			const [from, to] = [await at('ch1.typ'), await at('main.typ')];
			await page.mouse.move(from.x + 30, from.y + 15);
			await page.mouse.down();
			await page.mouse.move(to.x + 60, to.y + 15, { steps: 12 });
			await page.mouse.move(to.x + 20, to.y + 15, { steps: 6 });
			await page.mouse.up();
			equal(await tabs(page), '*ch1.typ main.typ new.typ');
			await page.getByRole('tab', { name: 'ch1.typ' }).focus();
			await page.keyboard.press('ArrowRight');
			equal(await tabs(page), 'ch1.typ *main.typ new.typ');
			// somebody deletes the open one
			await page.evaluate(() => {
				const ws = (document.querySelector('[data-workspace]') as any).workspace;
				ws.sync.doc.getMap('files').delete(ws.open);
			});
			equal(await tabs(page), '*ch1.typ new.typ');
		}
	],
	[
		'tabs: too many, and without the file list',
		async (page, app) => {
			const names = Array.from({ length: 14 }, (_, i) => `chapter-${i + 1}.typ`);
			const all = Object.fromEntries(names.map((n) => [n, n]));
			await open(page, app, await app.doc({ 'main.typ': 'x', ...all }));
			equal(await page.getByRole('button', { name: 'All open files' }).count(), 0);
			for (const n of names) await file(page, n).dblclick();
			const box = (await page.getByRole('tab', { name: 'chapter-14.typ' }).boundingBox())!;
			const more = page.getByRole('button', { name: 'All open files' });
			ok(box.x + box.width <= (await more.boundingBox())!.x + 1);
			await more.click();
			await page.getByRole('menuitem', { name: 'chapter-2.typ' }).waitFor();
			await shot(page, 'tabs-many');
			await page.getByRole('menuitem', { name: 'chapter-2.typ' }).click();
			await page.getByRole('tab', { name: 'chapter-2.typ', selected: true }).waitFor();
			await more.click();
			await page.getByRole('menuitem', { name: 'Close all others' }).click();
			equal(await tabs(page), '*chapter-2.typ');
			await page.getByRole('button', { name: 'Hide the file list' }).click();
			equal(await page.getByRole('navigation', { name: 'Files' }).count(), 0);
			await shot(page, 'tabs-alone');
			await page.getByRole('button', { name: 'Show the file list' }).click();
			await page.getByRole('navigation', { name: 'Files' }).waitFor();
		}
	],
	[
		'quick open: files, headings, commands',
		async (page, app) => {
			await open(page, app, await app.doc(FILES));
			await page.locator('.cm-content').click();
			const field = page.getByRole('combobox');
			const chosen = page.locator('[role=option][aria-selected=true]');
			await page.keyboard.press(`${mod}+p`);
			await field.waitFor();
			await page.getByText('Files, used last').waitFor();
			ok(!(await page.getByRole('listbox').innerText()).includes('chapter-'));
			await shot(page, 'quick');
			await field.fill('bou');
			await chosen.getByText('Boundary values').waitFor();
			equal(await chosen.locator('b').innerText(), 'Bou');
			equal(
				(await page.getByRole('option').allInnerTexts()).map((t) => t.split('\n')[0]).join(),
				'Boundary values,Other boundaries,bounds.typ'
			);
			await shot(page, 'quick-typed');
			await page.keyboard.press('Enter');
			await field.waitFor({ state: 'detached' });
			await page.waitForFunction(() => document.activeElement?.className.includes('cm-content'));
			ok((await tabs(page)).includes('*(ch1.typ)'));
			await page.keyboard.type('!');
			equal(await source(page), '= Heat\n!== Boundary values\ntext');
			// again, now by a file
			await page.keyboard.press(`${mod}+p`);
			await field.fill('lib');
			await page.keyboard.press('Enter');
			await page.waitForFunction(() => document.activeElement?.className.includes('cm-content'));
			ok((await tabs(page)).includes('*(lib.typ)'));
			await page.keyboard.press(`${mod}+p`);
			await field.fill('nothing like it');
			await page.getByText('Nothing with that name in this document').waitFor();
			await page.keyboard.press('Enter');
			await page.keyboard.press('Escape');
			await field.waitFor({ state: 'detached' });
			// a command that opens a dialog of its own
			await page.keyboard.press(`${mod}+p`);
			await field.fill('share');
			await page.keyboard.press('Enter');
			await page.getByRole('dialog', { name: /Share/ }).waitFor();
			await page.keyboard.press('Escape');
			await page.waitForFunction(() => !document.querySelector('[role=dialog]'));
			await page.keyboard.press(`${mod}+p`);
			await field.fill('hide file');
			await page.keyboard.press('Enter');
			await page.getByRole('button', { name: 'Show the file list' }).waitFor();
		}
	],
	[
		'the preview follows the cursor, if that is wanted',
		async (page, app) => {
			const text = Array.from({ length: 6 }, (_, i) => `Page ${i}`).join('\n#pagebreak()\n');
			await open(page, app, await app.doc({ 'main.typ': text }));
			const top = () =>
				page.evaluate(
					() => document.querySelector('[data-page]')!.closest('.overflow-auto')!.scrollTop
				);
			await page.locator('.cm-content').click();
			await page.keyboard.press(`${mod}+End`);
			await page.keyboard.type(' a');
			await page.waitForTimeout(700);
			equal(await top(), 0);
			const button = page.getByRole('button', { name: 'Follow the cursor' });
			await button.click();
			equal(await button.getAttribute('aria-pressed'), 'true');
			await page.waitForFunction(
				() => document.querySelector('[data-page]')!.closest('.overflow-auto')!.scrollTop > 1000
			);
			await shot(page, 'follow');
			// what can be seen doesn't move
			const before = await top();
			await page.locator('.cm-content').click();
			await page.keyboard.press(`${mod}+End`);
			await page.keyboard.type('b');
			await page.waitForTimeout(700);
			equal(await top(), before);
			await page.keyboard.press(`${mod}+Home`);
			await page.keyboard.press('ArrowRight');
			await page.waitForFunction(
				() => document.querySelector('[data-page]')!.closest('.overflow-auto')!.scrollTop < 300
			);
		}
	],
	[
		'who only reads has tabs and documentation, but pastes nothing',
		async (page, app) => {
			const id = await app.doc({ ...FILES, 'main.typ': '#rect[a]' });
			await app.as(`/api/doc/${id}/member/ana`, {
				method: 'PUT',
				body: '{"role":"read"}',
				headers: { 'content-type': 'application/json' }
			});
			await open(page, app, id, app.urlOf('ana'));
			await page.getByText('You can only read').waitFor();
			await file(page, 'ch1.typ').click();
			equal(await tabs(page), 'main.typ *(ch1.typ)');
			await page.getByRole('tab', { name: 'main.typ' }).click();
			await page.locator('.typ-func', { hasText: 'rect' }).hover();
			await page.locator('.cm-doc').waitFor();
			await page.evaluate(() => {
				const all = new DataTransfer();
				all.items.add(new File(['x'], 'image.png', { type: 'image/png' }));
				const e = new Event('paste', { bubbles: true, cancelable: true });
				Object.defineProperty(e, 'clipboardData', { value: all });
				document.querySelector('.cm-content')!.dispatchEvent(e);
			});
			await page.waitForTimeout(500);
			equal(await source(page), '#rect[a]');
			equal(await page.locator('[role=treeitem][data-path*=picture]').count(), 0);
			await page.locator('.cm-content').click();
			await page.keyboard.press(`${mod}+b`);
			await page.keyboard.press(`${mod}+p`);
			await page.getByRole('combobox').fill('histo');
			await page.getByText('Nothing with that name').waitFor();
			equal(await source(page), '#rect[a]');
		}
	]
]);
