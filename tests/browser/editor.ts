// The editor and the preview: `bun tests/browser/editor.ts [firefox|chromium]`.
import { equal, ok } from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { run, type App } from './app-server.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

async function open(page: Page, app: App, id: string) {
	await page.goto(`${app.url}/d/${id}`);
	await page.waitForSelector('.cm-content');
	await idle(page);
}
/** Everything typed is compiled and drawn. */
const idle = (page: Page) =>
	page.evaluate(async () => {
		const ws = (document.querySelector('[data-workspace]') as any).workspace;
		while (!ws.compiler) await new Promise((r) => setTimeout(r, 20));
		await ws.compiler.idle();
		while (document.querySelector('[data-page][data-late]'))
			await new Promise((r) => setTimeout(r, 10));
	});
const shown = (page: Page, n = 0) =>
	page.evaluate((n) => document.querySelectorAll('[data-page]')[n].shadowRoot!.innerHTML, n);
const source = (page: Page) =>
	page.evaluate(() => {
		const ws = (document.querySelector('[data-workspace]') as any).workspace;
		return ws.files.find((f: any) => f.id === ws.open).text.toString() as string;
	});
const caret = (page: Page) =>
	page.evaluate(
		() =>
			(document.querySelector('.cm-content') as any).cmTile.view.state.selection.main.head as number
	);
/** Puts the cursor at a place in the open file. */
const put = (page: Page, at: number) =>
	page.evaluate((at) => {
		const view = (document.querySelector('.cm-content') as any).cmTile.view;
		view.dispatch({ selection: { anchor: at }, scrollIntoView: true });
		view.focus();
	}, at);

await run([
	[
		'typing changes the page',
		async (page, app) => {
			await open(page, app, await app.doc({ 'main.typ': 'Hello' }));
			const before = await shown(page);
			ok(before.includes('<svg'));
			await put(page, 5);
			await page.keyboard.type(' world');
			await idle(page);
			equal(await source(page), 'Hello world');
			ok((await shown(page)) !== before);
		}
	],
	[
		'after each of 60 edits the patched page equals one drawn afresh',
		async (page, app) => {
			await open(
				page,
				app,
				await app.doc({ 'main.typ': '#set heading(numbering: "1.")\n= One\n\nText here\n\n= Two' })
			);
			const bad = await page.evaluate(async () => {
				const ws = (document.querySelector('[data-workspace]') as any).workspace;
				const text = ws.files[0].text;
				const at = text.toString().indexOf(' here');
				const bits = [
					'x',
					' some words',
					'\n\n',
					'$ sum_(i=1)^n i^2 $',
					'\n\n== Heading\n\n',
					' *bold* _it_',
					'#link("https://a.b")[l]'
				];
				const strip = (s: string) => {
					const e = new DOMParser().parseFromString(s, 'image/svg+xml').documentElement;
					for (const a of e.querySelectorAll('a'))
						for (const n of a.getAttributeNames()) if (/href/.test(n)) a.removeAttribute(n);
					return e;
				};
				const out: number[] = [];
				for (let i = 0; i < 60; i++) {
					const t = bits[(i >> 1) % bits.length];
					if (i % 2) text.delete(at, t.length);
					else text.insert(at, t);
					await ws.compiler.idle();
					while (document.querySelector('[data-late]')) await new Promise((r) => setTimeout(r, 5));
					const here = document.querySelector('[data-page]')!.shadowRoot!.querySelector('svg')!;
					if (!here.isEqualNode(strip(await ws.compiler.svg(0)))) out.push(i);
				}
				return out;
			});
			equal(bad.join(), '');
		}
	],
	[
		'only pages near the view are drawn, all have their size',
		async (page, app) => {
			const text = Array.from({ length: 40 }, (_, i) => `Page ${i}`).join('#pagebreak()\n');
			await open(page, app, await app.doc({ 'main.typ': text }));
			const all = () =>
				page.evaluate(() =>
					[...document.querySelectorAll('[data-page]')].map((p) => ({
						drawn: !!p.shadowRoot?.querySelector('svg'),
						high: p.getBoundingClientRect().height > 100
					}))
				);
			const a = await all();
			equal(a.length, 40);
			ok(a.every((p) => p.high));
			const drawn = a.filter((p) => p.drawn).length;
			ok(drawn >= 1 && drawn <= 4, `${drawn} drawn`);
			await page.evaluate(() => document.querySelectorAll('[data-page]')[30].scrollIntoView());
			await page.waitForFunction(() =>
				document.querySelectorAll('[data-page]')[30].shadowRoot?.querySelector('svg')
			);
			equal((await all())[0].drawn, false);
			await page.getByText('31 / 40').waitFor();
		}
	],
	[
		'an error: file and line, a click goes there, the page stays',
		async (page, app) => {
			await open(
				page,
				app,
				await app.doc({ 'main.typ': 'Fine\n\n#include "ch.typ"', 'ch.typ': 'One\n\nTwo' })
			);
			equal(await page.locator('[aria-label="Problems"]').count(), 0);
			const before = await shown(page);
			await page.evaluate(() => {
				const ws = (document.querySelector('[data-workspace]') as any).workspace;
				ws.files.find((f: any) => f.path === 'ch.typ').text.insert(5, '#foo ');
			});
			await idle(page);
			const row = page.locator('[aria-label="Problems"] button', {
				hasText: 'unknown variable: foo'
			});
			ok((await row.innerText()).includes('ch.typ:3'));
			equal(await shown(page), before);
			await page.getByText('Showing the last version without errors').waitFor();
			await row.click();
			await page.waitForSelector('.cm-problem');
			equal(await source(page), 'One\n\n#foo Two');
			equal(await caret(page), 6);
			// it goes when it is mended
			await page.keyboard.press('Backspace');
			for (let i = 0; i < 4; i++) await page.keyboard.press('Delete');
			await idle(page);
			equal(await page.locator('[aria-label="Problems"]').count(), 0);
			equal(await page.locator('.cm-problem').count(), 0);
		}
	],
	[
		'completion, hover and colours',
		async (page, app) => {
			await open(page, app, await app.doc({ 'main.typ': '= Title\n\n#let a = 12\n' }));
			await page.waitForSelector('.typ-heading');
			await page.waitForSelector('.typ-key');
			await page.hover('.typ-key'); // away from where the list opens
			await put(page, 21);
			await page.keyboard.type('#ima');
			const item = page.locator('.cm-tooltip-autocomplete li', { hasText: /^image/ }).first();
			await item.waitFor();
			await page.waitForTimeout(100); // CodeMirror ignores keys right after opening
			await item.click();
			ok((await source(page)).includes('#image('));
			await page.keyboard.press('Escape');
			await page.keyboard.press(`${mod}+a`);
			await page.keyboard.type('#text(red)[x]');
			await idle(page);
			await page.locator('.typ-func', { hasText: 'text' }).hover();
			await page.waitForSelector('.cm-tooltip-hover');
		}
	],
	[
		'the documentation under the pointer, only as text',
		async (page, app) => {
			const lib = `/// A *box*, see @other. <img src=x onerror="window.bad=1">
/// #link("javascript:window.bad=1")[evil] #link("https://a.b")[good]
///
/// \`\`\`example
/// #note[Hi]
/// \`\`\`
/// -> content
#let note(
  /// What is in it.
  /// -> content
  body,
  /// -> str
  title: "Note",
) = body
#let other = 1`;
			await open(
				page,
				app,
				await app.doc({
					'main.typ': '#import "lib.typ": note\n#note[x]\n#table[a]',
					'lib.typ': lib
				})
			);
			await page
				.locator('.cm-line', { hasText: '#note' })
				.locator('.typ-func', { hasText: 'note' })
				.hover();
			const doc = page.locator('.cm-tooltip-hover .cm-doc');
			await doc.waitFor();
			equal(await doc.locator('.cm-doc-sig').innerText(), 'note(body, title: "Note") → content');
			const text = await doc.innerText();
			ok(text.includes('<img src=x') && text.includes('What is in it.'), text);
			ok(text.includes('required') && text.includes('From lib.typ'), text);
			equal(await doc.locator('img').count(), 0);
			equal(
				await doc.locator('a').evaluateAll((all) => all.map((a) => a.getAttribute('href')).join()),
				'https://a.b'
			);
			equal(await doc.locator('pre').innerText(), '#note[Hi]');
			await doc.getByRole('button', { name: 'other' }).click();
			equal(await caret(page), lib.lastIndexOf('other'));
			ok((await source(page)) === lib);
			equal(await page.evaluate(() => (window as any).bad), undefined);
			// Typst's own
			await page.evaluate(() => {
				const ws = (document.querySelector('[data-workspace]') as any).workspace;
				ws.goto('/main.typ', 0);
			});
			await page.mouse.move(5, 5);
			await page
				.locator('.cm-line', { hasText: '#table' })
				.locator('.typ-func', { hasText: 'table' })
				.hover();
			await doc.getByText('in Typst’s documentation').waitFor();
			ok((await doc.innerText()).includes('columns'));
		}
	],
	[
		'the parameters while a call is typed',
		async (page, app) => {
			await open(page, app, await app.doc({ 'main.typ': 'Text ' }));
			await put(page, 5);
			const hint = page.locator('.cm-hint');
			await page.keyboard.type('#rect(');
			await hint.waitFor();
			equal(await hint.locator('.cm-doc-sig b').innerText(), 'body');
			await page.keyboard.type('fill: ');
			await hint.locator('.cm-doc-sig b', { hasText: 'fill: none' }).waitFor();
			await page.keyboard.press('Escape');
			await page.keyboard.press('Escape');
			await hint.waitFor({ state: 'detached' });
			await page.keyboard.press(`${mod}+Shift+Space`);
			await hint.waitFor();
			await page.keyboard.type('red)');
			await hint.waitFor({ state: 'detached' });
			ok((await source(page)).startsWith('Text #rect(fill: red)'), await source(page));
		}
	],
	[
		'comments of tidy: colours, types, and the whole comment at once',
		async (page, app) => {
			await open(
				page,
				app,
				await app.doc({ 'main.typ': '/// See @f. -> int\n#let f(x) = x\n\n#let g(a, b: 1) = a' })
			);
			const at = (await source(page)).indexOf('#let g') - 1;
			await page.locator('.typ-comment .typ-key', { hasText: 'int' }).waitFor();
			await page.locator('.typ-comment .typ-ref', { hasText: '@f' }).waitFor();
			await put(page, at);
			await page.keyboard.type('///');
			const item = page.locator('.cm-tooltip-autocomplete li', { hasText: 'Document this' });
			await item.waitFor();
			ok((await item.innerText()).includes('2 parameters'));
			await page.waitForTimeout(100);
			await page.keyboard.press('Enter');
			await page.keyboard.type('Gives a.');
			const text = await source(page);
			ok(text.includes('/// Gives a.\n/// -> content\n#let g(\n  /// \n  /// -> any\n  a,'), text);
			ok(text.endsWith('  b: 1,\n) = a'), text);
			await idle(page);
			equal(await page.locator('[aria-label="Problems"]').count(), 0);
		}
	],
	[
		'several cursors, and undoing what they wrote',
		async (page, app) => {
			await open(page, app, await app.doc({ 'main.typ': 'one x\none y\none z' }));
			await put(page, 1);
			for (let i = 0; i < 4; i++) await page.keyboard.press(`${mod}+d`);
			await page.keyboard.type('two');
			equal(await source(page), 'two x\ntwo y\ntwo z');
			await page.keyboard.press(`${mod}+z`);
			equal(await source(page), 'one x\none y\none z');
			await put(page, 0);
			const line = await page.locator('.cm-line').nth(2).boundingBox();
			await page.keyboard.down('Alt');
			await page.mouse.click(line!.x + 7, line!.y + line!.height / 2);
			await page.keyboard.up('Alt');
			await page.keyboard.type('-');
			equal((await source(page)).split('-').length, 3);
		}
	],
	[
		'bold, italic and lists',
		async (page, app) => {
			await open(page, app, await app.doc({ 'main.typ': 'a word\n\n- one\n#let x = 1' }));
			await put(page, 2);
			await page.keyboard.press('Shift+End');
			await page.keyboard.press(`${mod}+b`);
			const is = (text: string) =>
				page.waitForFunction((text) => {
					const ws = (document.querySelector('[data-workspace]') as any).workspace;
					return ws.file.text.toString().startsWith(text);
				}, text);
			await is('a *word*\n');
			await page.keyboard.press(`${mod}+i`);
			await is('a *_word_*\n');
			await page.keyboard.press(`${mod}+i`);
			await page.waitForTimeout(100);
			await page.keyboard.press(`${mod}+b`);
			await is('a word\n');
			await page.waitForSelector('.typ-marker');
			await put(page, 'a word\n\n- one'.length);
			await page.keyboard.press('Enter');
			await page.keyboard.type('two');
			await page.keyboard.press('Enter');
			await page.waitForTimeout(100);
			await page.keyboard.press('Enter');
			equal(await source(page), 'a word\n\n- one\n- two\n\n#let x = 1');
			// not in code
			await put(page, (await source(page)).length);
			await page.keyboard.press(`${mod}+b`);
			await page.waitForTimeout(200);
			ok((await source(page)).endsWith('#let x = 1'));
		}
	],
	[
		'pasting pictures, tables and addresses',
		async (page, app) => {
			await open(
				page,
				app,
				await app.doc({
					'ch/one.typ': 'Text ',
					'main.typ': '#include "ch/one.typ"',
					'images/a.txt': ''
				})
			);
			await page.evaluate(() =>
				(document.querySelector('[data-workspace]') as any).workspace.goto('/ch/one.typ', 5)
			);
			await page.waitForFunction(
				() => document.querySelector('.cm-content')?.textContent === 'Text '
			);
			await put(page, 5);
			const paste = (data: Record<string, string>, picture = false) =>
				page.evaluate(
					([data, picture]) => {
						const all = new DataTransfer();
						for (const [k, v] of Object.entries(data)) all.setData(k, v);
						const png = Uint8Array.from(
							atob(
								'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
							),
							(c) => c.charCodeAt(0)
						);
						if (picture) all.items.add(new File([png], 'image.png', { type: 'image/png' }));
						// (Firefox doesn't take over what a made-up event is given)
						const e = new Event('paste', { bubbles: true, cancelable: true });
						Object.defineProperty(e, 'clipboardData', { value: all });
						document.querySelector('.cm-content')!.dispatchEvent(e);
					},
					[data, picture] as const
				);
			await paste({}, true);
			const name = page.locator('.cm-name input');
			await name.waitFor();
			equal(await source(page), 'Text #image("/images/picture.png")');
			await page.waitForFunction(() => document.activeElement?.closest('.cm-name'));
			await page.keyboard.type('sketch');
			await page.keyboard.press('Enter');
			await name.waitFor({ state: 'detached' });
			equal(await source(page), 'Text #image("/images/sketch.png")');
			await idle(page);
			ok((await shown(page)).includes('<image'));
			equal(await page.locator('[aria-label="Problems"]').count(), 0);
			// the text goes in one step
			await page.keyboard.press(`${mod}+z`);
			equal(await source(page), 'Text ');
			await page.keyboard.press('End');
			await paste({
				'text/plain': 'a\tb',
				'text/html': '<table><tr><th>A_1<th>B</tr><tr><td>1<td>2</tr></table>'
			});
			await page.waitForFunction(() =>
				document.querySelector('.cm-content')!.textContent!.includes('table.header')
			);
			equal(
				await source(page),
				'Text #table(\n  columns: 2,\n  table.header([A\\_1], [B]),\n  [1], [2],\n)'
			);
			await put(page, 0);
			await page.keyboard.press('Shift+ArrowRight');
			await page.keyboard.press('Shift+ArrowRight');
			// with Shift only as text
			const plain = { key: 'V', shiftKey: true, bubbles: true };
			await page.evaluate(
				(k) =>
					document.querySelector('.cm-content')!.dispatchEvent(new KeyboardEvent('keydown', k)),
				plain
			);
			await paste({ 'text/plain': 'https://typst.app/' });
			ok((await source(page)).startsWith('https://typst.app/xt'));
			await page.keyboard.press(`${mod}+z`);
			await put(page, 0);
			await page.keyboard.press('Shift+ArrowRight');
			await page.keyboard.press('Shift+ArrowRight');
			await paste({ 'text/plain': 'https://typst.app/' });
			await page.waitForFunction(() =>
				document
					.querySelector('.cm-content')!
					.textContent!.startsWith('#link("https://typst.app/")[Te]xt')
			);
			await idle(page);
			equal(await page.locator('[aria-label="Problems"]').count(), 0);
		}
	],
	[
		'what others write while the answer comes damages nothing',
		async (page, app) => {
			await open(
				page,
				app,
				await app.doc({ 'main.typ': 'one two three\n\n///\n#let f(x) = x', 'b.typ': 'B' })
			);
			const all = () => source(page);
			/** As somebody else would: not through the editor. */
			const write = (at: number, text: string) =>
				page.evaluate(
					([at, text]) =>
						(document.querySelector('[data-workspace]') as any).workspace.files
							.find((f: any) => f.path === 'main.typ')
							.text.insert(at, text),
					[at, text] as const
				);
			const is = (part: string) =>
				page.waitForFunction(
					(part) =>
						(document.querySelector('[data-workspace]') as any).workspace.files
							.find((f: any) => f.path === 'main.typ')
							.text.toString()
							.includes(part),
					part
				);
			// the list for the whole comment is open
			await put(page, 18);
			await page.keyboard.press('Control+Space');
			await page.locator('.cm-tooltip-autocomplete li', { hasText: 'Document this' }).waitFor();
			await write(0, 'Intro 🎉 ');
			await page.waitForTimeout(150);
			await page.keyboard.press('Enter');
			await is(')');
			const text = await all();
			ok(text.startsWith('Intro 🎉 one two three\n\n/// '), text);
			ok(!text.includes('))') && !text.includes(')let'), text);

			const paste = (data: Record<string, string>, picture = false) =>
				page.evaluate(
					([data, picture]) => {
						const all = new DataTransfer();
						for (const [k, v] of Object.entries(data)) all.setData(k, v);
						if (picture) all.items.add(new File(['x'], 'image.png', { type: 'image/png' }));
						const e = new Event('paste', { bubbles: true, cancelable: true });
						Object.defineProperty(e, 'clipboardData', { value: all });
						document.querySelector('.cm-content')!.dispatchEvent(e);
					},
					[data, picture] as const
				);
			const table = {
				'text/plain': 'a\tb',
				'text/html': '<table><tr><td>a<br>c<td>b</tr></table>'
			};
			// typing goes on behind what was pasted
			await put(page, 0);
			await paste(table);
			await page.keyboard.type('after');
			await is('[a c], [b],\n)after');
			// another file is opened at once
			await page.evaluate(() =>
				(document.querySelector('.cm-content') as any).cmTile.view.dispatch({
					selection: { anchor: 0 }
				})
			);
			await paste(table);
			await page.evaluate(() =>
				(document.querySelector('[data-workspace]') as any).workspace.goto('/b.typ', 0)
			);
			await is(')#table(');
			equal(await all(), 'B');
		}
	],
	[
		'a slow picture goes where it was pasted, with several cursors only once',
		async (page, app) => {
			await open(page, app, await app.doc({ 'main.typ': 'one two three' }));
			await page.route('**/blob', async (route) => {
				await new Promise((r) => setTimeout(r, 600));
				await route.continue();
			});
			const paste = () =>
				page.evaluate(() => {
					const all = new DataTransfer();
					all.items.add(new File(['x'], 'image.png', { type: 'image/png' }));
					const e = new Event('paste', { bubbles: true, cancelable: true });
					Object.defineProperty(e, 'clipboardData', { value: all });
					document.querySelector('.cm-content')!.dispatchEvent(e);
				});
			await put(page, 3);
			await paste();
			await page.evaluate(() =>
				(document.querySelector('.cm-content') as any).cmTile.view.dispatch({
					selection: { anchor: 4, head: 7 }
				})
			);
			const name = page.locator('.cm-name input');
			await name.waitFor();
			equal(await source(page), 'one#image("picture.png") two three');
			await page.keyboard.press('Escape');
			await page.evaluate(() => {
				const view = (document.querySelector('.cm-content') as any).cmTile.view;
				const S = view.state.selection.constructor;
				const at = view.state.doc.length;
				view.dispatch({ selection: S.create([S.cursor(0), S.cursor(at)], 1) });
				view.focus();
			});
			await paste();
			await name.waitFor();
			await page.waitForFunction(() => document.activeElement?.closest('.cm-name'));
			await page.keyboard.type('last');
			await page.keyboard.press('Enter');
			await name.waitFor({ state: 'detached' });
			equal(await source(page), 'one#image("picture.png") two three#image("last.png")');
		}
	],
	[
		'bold does not wait for the compiler; without files there is nothing to write in',
		async (page, app) => {
			await open(page, app, await app.doc({ 'main.typ': '' }));
			await put(page, 0);
			await page.keyboard.type('x ');
			await page.keyboard.press(`${mod}+b`);
			await page.keyboard.type('bold');
			await page.waitForFunction(() =>
				document.querySelector('.cm-content')!.textContent!.includes('*')
			);
			equal(await source(page), 'x *bold*');
			await page.keyboard.type('er');
			equal(await source(page), 'x *bolder*');
			await page.evaluate(() => {
				const ws = (document.querySelector('[data-workspace]') as any).workspace;
				ws.sync.doc.getMap('files').delete(ws.open);
			});
			await page.locator('.cm-content[contenteditable=false]').waitFor();
			equal((await page.locator('.cm-content').innerText()).trim(), '');
		}
	],
	[
		'a picture is not added when writing was forbidden meanwhile',
		async (page, app) => {
			const id = await app.doc({ 'main.typ': 'a' });
			const role = (role: string) =>
				app.as(`/api/doc/${id}/member/ana`, {
					method: 'PUT',
					body: JSON.stringify({ role }),
					headers: { 'content-type': 'application/json' }
				});
			await role('write');
			await page.goto(`${app.urlOf('ana')}/d/${id}`);
			await page.waitForSelector('.cm-content');
			await idle(page);
			await page.route('**/blob', async (route) => {
				const answer = await route.fetch();
				await role('read');
				await page.getByText('You can only read').first().waitFor();
				await route.fulfill({ response: answer });
			});
			await page.evaluate(() => {
				const all = new DataTransfer();
				all.items.add(new File(['x'], 'image.png', { type: 'image/png' }));
				const e = new Event('paste', { bubbles: true, cancelable: true });
				Object.defineProperty(e, 'clipboardData', { value: all });
				document.querySelector('.cm-content')!.dispatchEvent(e);
			});
			await page.getByText('The picture isn’t added').waitFor();
			equal(await source(page), 'a');
			equal(await page.locator('[role=treeitem]').count(), 1);
		}
	],
	[
		'packages are completed from the index',
		async (page, app) => {
			await open(page, app, await app.doc({ 'main.typ': '' }));
			await put(page, 0);
			await page.keyboard.type('#import "@preview/touyi');
			const item = page
				.locator('.cm-tooltip-autocomplete li', { hasText: '@preview/touying:' })
				.first();
			await item.waitFor();
			await page.waitForTimeout(100);
			await item.click();
			ok(/@preview\/touying:\d+\.\d+\.\d+"$/.test(await source(page)), await source(page));
		}
	],
	[
		'both jumps, and the definition in another file',
		async (page, app) => {
			const main = `#import "lib.typ": thing\n${'Word word.\n\n'.repeat(3)}#pagebreak()\nTarget #thing`;
			await open(
				page,
				app,
				await app.doc({ 'main.typ': main, 'lib.typ': '\n\n#let thing = [Thing]' })
			);
			await put(page, main.indexOf('Target') + 2);
			await page.keyboard.press(`${mod}+j`);
			await page.getByText('2 / 2').waitFor();
			await idle(page);
			// the first word of page 2, from the preview to the source
			await put(page, 0);
			const box = await page.evaluate(
				async (at) => {
					const ws = (document.querySelector('[data-workspace]') as any).workspace;
					const [p] = await ws.compiler.fromCursor('/main.typ', at);
					const r = document.querySelectorAll('[data-page]')[p.page].getBoundingClientRect();
					const scale = r.width / ws.compiler.pages[p.page].width;
					return { x: r.x + (p.x + 3) * scale, y: r.y + (p.y - 3) * scale };
				},
				main.indexOf('Target') + 2
			);
			await page.mouse.click(box.x, box.y);
			await page.waitForFunction((at) => {
				const h = (document.querySelector('.cm-content') as any).cmTile.view.state.selection.main
					.head;
				return h >= at && h <= at + 6;
			}, main.indexOf('Target'));
			await page
				.locator('.cm-line', { hasText: 'Target' })
				.locator('.typ-func, .typ-pol')
				.last()
				.click({ modifiers: [mod] });
			await page.waitForFunction(() =>
				document.querySelector('.cm-content')!.textContent!.includes('#let thing')
			);
		}
	],
	[
		'links: http opens in a new tab, javascript: does nothing',
		async (page, app) => {
			await open(
				page,
				app,
				await app.doc({
					'main.typ': `#set text(40pt)\n#link("javascript:document.title=1")[AAAA]\n\n#link("${app.url}/api/doc")[BBBB]`
				})
			);
			equal((await shown(page)).includes('javascript:'), false);
			const title = await page.title();
			const at = (n: number) =>
				page.evaluate((n) => {
					const r = document
						.querySelector('[data-page]')!
						.shadowRoot!.querySelectorAll('a')
						[n].getBoundingClientRect();
					return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
				}, n);
			let opened = 0;
			page.context().on('page', () => opened++);
			for (const button of ['left', 'middle'] as const) {
				const a = await at(0);
				await page.mouse.click(a.x, a.y, { button });
			}
			await page.waitForTimeout(300);
			equal(opened, 0);
			equal(await page.title(), title);
			// a middle click makes Firefox scroll with the mouse; the next click only ends that
			const free = (await page.locator('[data-page]').first().boundingBox())!;
			await page.mouse.click(free.x + 5, free.y + 5);
			const b = await at(1);
			const popup = page.context().waitForEvent('page');
			await page.mouse.click(b.x, b.y);
			const tab = await popup;
			await tab.waitForLoadState();
			equal(await tab.evaluate(() => window.opener === null), true);
		}
	],
	[
		'undo takes back only what was typed here',
		async (page, app) => {
			const id = await app.doc({ 'main.typ': 'base' });
			await open(page, app, id);
			const other = await page.context().newPage();
			await open(other, app, id);
			await put(page, 4);
			await page.keyboard.type(' mine');
			await other.waitForFunction(
				() => document.querySelector('.cm-content')!.textContent === 'base mine'
			);
			await put(other, 0);
			await other.keyboard.type('theirs ');
			await page.waitForFunction(
				() => document.querySelector('.cm-content')!.textContent === 'theirs base mine'
			);
			await page.locator('.cm-content').focus();
			await page.keyboard.press(`${mod}+z`);
			await page.waitForFunction(
				() => document.querySelector('.cm-content')!.textContent === 'theirs base'
			);
			await page.keyboard.press(`${mod}+z`);
			equal(await source(page), 'theirs base');
			await page.keyboard.press(`${mod}+Shift+z`);
			equal(await source(page), 'theirs base mine');
		}
	],
	[
		'zoom',
		async (page, app) => {
			await open(page, app, await app.doc({ 'main.typ': 'x' }));
			const width = () =>
				page.evaluate(() => document.querySelector('[data-page]')!.getBoundingClientRect().width);
			const fit = await width();
			await page.getByLabel('Larger').click();
			ok((await width()) > fit * 1.1);
			await page.getByLabel('Smaller').click();
			await page.getByLabel('Smaller').click();
			ok((await width()) < fit);
			await page.getByTitle('Fit width').click();
			ok(Math.abs((await width()) - fit) < 1);
		}
	],
	[
		'a package from another document: its changes arrive, a release stays',
		async (page, app, browser) => {
			const name = `live-${browser.browserType().name()}`;
			const toml = (v: string) =>
				`[package]\nname = "${name}"\nversion = "${v}"\nentrypoint = "lib.typ"\n`;
			const pkg = await app.doc({ 'typst.toml': toml('1.0.0'), 'lib.typ': '#let x = [One]' });
			const id = await app.doc({
				'main.typ': `#import "@markus/${name}:1.0.0": x\n#x`
			});
			await open(page, app, id);
			const words = async (s: string, n = 1) =>
				page.waitForFunction(
					([s, n]) => {
						const c = (document.querySelector('[data-workspace]') as any).workspace.compiler;
						return s === 'ok'
							? c.pages.length === n && !c.problems.length
							: c.problems[0]?.message.includes(s);
					},
					[s, n] as const
				);
			await words('ok');
			const other = await page.context().newPage();
			await open(other, app, pkg);
			const put = (path: string, text: string) =>
				other.evaluate(
					([path, text]) => {
						const ws = (document.querySelector('[data-workspace]') as any).workspace;
						const t = ws.files.find((f: any) => f.path === path).text;
						t.delete(0, t.length);
						t.insert(0, text);
					},
					[path, text]
				);
			await page.bringToFront();
			await put('lib.typ', '#let x = [A#pagebreak()B]');
			await words('ok', 2);
			// with a mistake in it for a while
			await put('lib.typ', '#let x = ');
			await words('expected expression');
			await put('lib.typ', '#let x = [A#pagebreak()B#pagebreak()C]');
			await words('ok', 3);
			// a version that comes later
			await page.evaluate((name) => {
				const t = (document.querySelector('[data-workspace]') as any).workspace.file.text;
				const s = `"@markus/${name}:1.0.0"`;
				const at = t.toString().indexOf(s) + s.length - 4;
				t.delete(at, 1);
				t.insert(at, '1');
			}, name);
			await words('not found or not released');
			await put('typst.toml', toml('1.1.0'));
			await words('ok', 3);
			// released: nobody asks any more, and it stays
			await other.evaluate(async () => {
				const ws = (document.querySelector('[data-workspace]') as any).workspace;
				while (ws.sync.status !== 'saved') await new Promise((r) => setTimeout(r, 20));
			});
			const r = await app.as(`/api/doc/${pkg}/release`, {
				method: 'POST',
				body: '{"version":"1.1.0"}'
			});
			equal(r.status, 200);
			await page.waitForTimeout(4000);
			let asked = 0;
			page.on('request', (r) => r.url().includes('/packages/') && asked++);
			await put('lib.typ', '#let x = [One]');
			await page.waitForTimeout(4000);
			await words('ok', 3);
			equal(asked, 0);
		}
	]
]);
