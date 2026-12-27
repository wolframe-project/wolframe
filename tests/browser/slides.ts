// Presenting: `bun tests/browser/slides.ts [firefox|chromium]`. With LOOK=<folder> also pictures of the
// states, in both themes.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { zip } from '../../src/lib/zip.ts';
import { run, type App } from './app-server.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
const kind = (page: Page) => page.context().browser()!.browserType().name();
const person = (page: Page, name: string) => `${name}-${kind(page)}`;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

const TALK = `#import "@preview/touying:0.8.1": *
#import themes.simple: *
#show: simple-theme.with(aspect-ratio: "16-9")
#title-slide[= Heat in thin plates]
== Why plates?
Text
#speaker-note[Thank *Ana* first]
== Thin plates
- Much thinner than wide
#pause
- So heat flows in one direction
#pause
- The edges can be left out
#speaker-note[SECRET note
- That is why
]
== Four materials
#table(columns: 2, [Copper], [8,960], [Glass], [2,500])
== Thank you
Questions?
`;
const PLAIN =
	'#set page(paper: "presentation-16-9")\n= One\n#pagebreak()\n= Two\n\nmore\n#pagebreak()\n= Three\n';

async function make(app: App, user: string, files: Record<string, string>) {
	const bytes = zip(
		Object.entries(files).map(([path, s]) => ({ path, bytes: new TextEncoder().encode(s) }))
	);
	const r = await app.server.as(user)('/api/import?title=Heat in thin plates', {
		method: 'POST',
		body: bytes as Uint8Array<ArrayBuffer>,
		headers: { 'content-type': 'application/octet-stream' }
	});
	return ((await r.json()) as { id: string }).id;
}
const watched = (p: Page) => {
	p.setDefaultTimeout(15_000);
	p.on('pageerror', (e) => console.log(`   error in ${p.url()}: ${e.message}`));
	return p;
};
/** Runs in the presenter's window, with what it works on. */
const ask = <T>(p: Page, fn: (present: any) => T): Promise<T> =>
	p.evaluate(`(${fn})(document.querySelector('[data-present]').present)`) as Promise<T>;
const spot = (p: Page) => ask(p, (x) => `${x.at.slide + 1}.${x.at.step + 1}`);
const until = async (what: string, is: () => Promise<boolean>) => {
	for (let i = 0; i < 300; i++) {
		if (await is().catch(() => false)) return;
		await new Promise((r) => setTimeout(r, 40));
	}
	throw new Error(`never: ${what}`);
};
const at = (p: Page, where: string) =>
	until(`slide ${where}`, async () => (await spot(p)) === where);

/** The presenter's window of a document, without the editor. */
async function presenter(page: Page, app: App, user: string, id: string) {
	await page.goto(`${app.urlOf(user)}/d/${id}/present`);
	await page.locator('[data-current] [data-drawn]').waitFor();
	return page;
}
/** Opens the projector's window from it. */
async function open(p: Page) {
	const [s] = await Promise.all([p.waitForEvent('popup'), button(p, 'Open the slides').click()]);
	watched(s);
	await s.locator('[data-slide] [data-drawn]').waitFor();
	await p.getByText('The slides are shown').waitFor();
	return s;
}
/** The page it has drawn. */
const pageShown = (s: Page) =>
	s
		.locator('[data-slide] [data-drawn]')
		.first()
		.evaluate((host) => host.shadowRoot!.innerHTML);

const look = async (p: Page, name: string) => {
	if (!process.env.LOOK) return;
	const dir = `${process.env.LOOK}/${kind(p)}`;
	for (const scheme of ['light', 'dark'] as const) {
		await p.emulateMedia({ colorScheme: scheme });
		await p.waitForTimeout(250);
		await p.screenshot({ path: `${dir}-${name}-${scheme}.png` });
	}
	await p.emulateMedia({ colorScheme: 'light' });
};
const middle = async (p: Page, where: string, x = 0.5, y = 0.5) => {
	const b = (await p.locator(where).first().boundingBox())!;
	return [b.x + b.width * x, b.y + b.height * y] as const;
};
/** Where something is on its slide, in shares. */
const share = (p: Page, what: string, slide: string) =>
	p.evaluate(
		([what, slide]) => {
			const a = document.querySelector(what)!.getBoundingClientRect();
			const b = document.querySelector(slide)!.getBoundingClientRect();
			const [x, y] = [a.x + a.width / 2 - b.x, a.y + a.height / 2 - b.y];
			return [x / b.width, y / b.height].map((n) => Math.round(n * 100) / 100);
		},
		[what, slide]
	);

await run([
	[
		'from the editor: two windows, the keys work in both, and no note on the projector',
		async (page, app) => {
			const user = person(page, 'ina');
			const id = await make(app, user, { 'main.typ': TALK });
			await page.goto(`${app.urlOf(user)}/d/${id}`);
			const [p] = await Promise.all([page.waitForEvent('popup'), button(page, 'Present').click()]);
			watched(p);
			await p.locator('[data-current] [data-drawn]').waitFor();
			await p.getByText('Slide 1 of 5').waitFor();
			await look(p, 'start');
			const s = await open(p);
			await s.getByText('Move this window to the projector').waitFor();
			equal(await ask(p, (x) => x.begun), false);
			// a clicker's key in one window, then in the other: one step each
			await p.keyboard.press('PageDown');
			await at(p, '2.1');
			await p.locator('[data-notes] b', { hasText: 'Ana' }).waitFor();
			await s.bringToFront();
			await s.keyboard.press('ArrowRight');
			await at(p, '3.1');
			await s.keyboard.press(' ');
			await at(p, '3.2');
			await p.getByText('Step 2 of 3').waitFor();
			await p.getByText('SECRET note').waitFor();
			await look(p, 'talk');
			ok(!(await s.content()).includes('SECRET'), 'a note is in the slides window');
			ok(!(await s.evaluate(() => JSON.stringify(sessionStorage))).includes('SECRET'));
			// past the steps, a number, the ends
			await s.keyboard.press('Shift+ArrowRight');
			await at(p, '4.1');
			await p.bringToFront();
			await p.keyboard.type('3');
			await p.getByText('Go to 3').waitFor();
			await look(p, 'number');
			await p.keyboard.press('Enter');
			await at(p, '3.1');
			await p.keyboard.press('End');
			await at(p, '5.1');
			await p.getByText('This is the last slide').waitFor();
			await p.keyboard.press('ArrowRight');
			await at(p, '5.1');
			await p.keyboard.press('ArrowLeft');
			await p.keyboard.press('ArrowLeft');
			await at(p, '3.3');
			// the buttons, and the keys after them
			await button(p, 'Back').click();
			await p.keyboard.press(' ');
			await at(p, '3.3');
			// the same window again, not a second one
			await page.bringToFront();
			await button(page, 'Present').click();
			await page.waitForTimeout(500);
			equal(page.context().pages().length, 3);
			await at(p, '3.3');
		}
	],
	[
		'both windows show the same slide; black, overview',
		async (page, app) => {
			const user = person(page, 'jon');
			const id = await make(app, user, { 'main.typ': TALK });
			const p = await presenter(watched(page), app, user, id);
			const s = await open(p);
			const first = await pageShown(s);
			await p.keyboard.press('3');
			await p.keyboard.press('Enter');
			await until('another picture', async () => (await pageShown(s)) !== first);
			await p.keyboard.press('b');
			await p.getByText('The projector is black').waitFor();
			await until('black', async () => !(await s.locator('[data-slide] [data-drawn]').isVisible()));
			await look(p, 'black');
			await button(p, 'Show the slide').click();
			await until('not black', () => s.locator('[data-slide] [data-drawn]').isVisible());
			const before = await pageShown(s);
			await p.keyboard.press('o');
			await p.getByRole('button', { name: /^Back to the slide/ }).waitFor();
			await look(p, 'overview');
			await p.keyboard.press('ArrowRight');
			await p.waitForTimeout(150);
			equal(await pageShown(s), before);
			equal(await spot(p), '3.1');
			await p.keyboard.press('Enter');
			await at(p, '4.1');
			await until('the chosen one', async () => (await pageShown(s)) !== before);
			await p.keyboard.press('o');
			await p.getByRole('group', { name: 'All slides' }).getByRole('button').nth(1).click();
			await at(p, '2.1');
			// a number there
			for (const k of ['o', '5', 'Enter']) await p.keyboard.press(k);
			await at(p, '5.1');
			equal(await ask(p, (x) => x.overview), false);
			// full screen and back: nothing is sent again
			await s.evaluate(() => {
				const w = window as any;
				w.pages = 0;
				const c = new BroadcastChannel(`wolframe:talk:${location.hash.slice(1)}`);
				c.onmessage = (e) => {
					w.pages += e.data.is === 'page' ? 1 : 0;
					w.heard = true;
				};
			});
			await s.bringToFront();
			await s.keyboard.press('f');
			await until('full', () => s.evaluate(() => !!document.fullscreenElement));
			// two quick clicks are two steps, and it stays full
			await p.evaluate(() =>
				(document.querySelector('[data-present]') as any).present.act('first')
			);
			await at(p, '1.1');
			await s.mouse.dblclick(...(await middle(s, '[data-slide]')));
			await at(p, '3.1');
			equal(await s.evaluate(() => !!document.fullscreenElement), true);
			await s.keyboard.press('f');
			await s.getByText('Move this window to the projector').waitFor();
			deepEqual(await s.evaluate(() => [(window as any).pages, (window as any).heard]), [0, true]);
		}
	],
	[
		'the slides stay as they were until “Take over”; an error changes nothing',
		async (page, app) => {
			const user = person(page, 'kim');
			const id = await make(app, user, { 'main.typ': TALK });
			const p = await presenter(watched(page), app, user, id);
			const s = await open(p);
			await p.keyboard.press('4');
			await p.keyboard.press('Enter');
			await at(p, '4.1');
			const e = watched(await page.context().newPage());
			await e.goto(`${app.urlOf(user)}/d/${id}`);
			await e.waitForSelector('.cm-content');
			const write = (from: string, to: string) =>
				e.evaluate(
					([from, to]) => {
						const ws = (document.querySelector('[data-workspace]') as any).workspace;
						const text = ws.files.find((f: any) => f.path === 'main.typ').text;
						const i = text.toString().indexOf(from);
						text.delete(i, from.length);
						text.insert(i, to);
					},
					[from, to]
				);
			await until('the editor', () =>
				e.evaluate(() => !!(document.querySelector('[data-workspace]') as any).workspace.compiler)
			);
			await write('== Why plates?', '== An extra one\nx\n== Why plates?');
			await p.getByText('The document has changed').waitFor();
			await look(p, 'changed');
			equal(await ask(p, (x) => x.deck.slides.length), 5);
			await button(p, 'Take over').click();
			await p.getByText('Slide 5 of 6').waitFor();
			equal(await ask(p, (x) => x.current.title), 'Four materials');
			const good = await pageShown(s);
			await write('== Thank you', '#nothing-like-that\n== Thank you');
			await p.getByText('The document has changed').waitFor();
			await button(p, 'Take over').click();
			await p.getByText('The document has an error').waitFor();
			equal(await ask(p, (x) => x.deck.slides.length), 6);
			equal(await pageShown(s), good);
			equal(await s.getByText('error').count(), 0);
			await write('#nothing-like-that\n', '');
			await e.waitForTimeout(800);
			await button(p, 'Take over').click();
			await until('taken over', () => ask(p, (x) => !x.changed && !x.taking));
		}
	],
	[
		'each window can be loaded again or closed, and the talk goes on without the server',
		async (page, app) => {
			const user = person(page, 'lea');
			const id = await make(app, user, { 'main.typ': TALK });
			const p = await presenter(watched(page), app, user, id);
			const s = await open(p);
			await p.keyboard.press('s');
			for (const k of ['3', 'Enter', 'ArrowRight']) await p.keyboard.press(k);
			await at(p, '3.2');
			await p.keyboard.press('d');
			const [x, y] = await middle(p, '[data-current]', 0.2, 0.2);
			await p.mouse.move(x, y);
			await p.mouse.down();
			await p.mouse.move(x + 100, y + 30, { steps: 5 });
			await p.mouse.up();
			await p.keyboard.press('Escape');
			await s.locator('[data-slide] path[vector-effect]').waitFor();
			await p.waitForTimeout(1200);
			const time = await ask(p, (x) => x.total);
			// the projector keeps its slide meanwhile
			await s.evaluate(() => {
				const w = window as any;
				w.gone = 0;
				const look = () => {
					const slide = document.querySelector('[data-slide]');
					if (!slide || getComputedStyle(slide).visibility === 'hidden') w.gone++;
					w.looking = requestAnimationFrame(look);
				};
				look();
			});
			await p.reload();
			await p.locator('[data-current] [data-drawn]').waitFor();
			await at(p, '3.2');
			equal(await s.evaluate(() => (window as any).gone), 0);
			ok((await ask(p, (x) => x.total)) >= time, 'the time went back');
			await p.locator('[data-current] path[vector-effect]').waitFor();
			await p.getByText('The slides are shown').waitFor();
			await p.keyboard.press('ArrowRight');
			await at(p, '3.3');
			await s.reload();
			await s.locator('[data-slide] [data-drawn]').waitFor();
			await s.locator('[data-slide] path[vector-effect]').waitFor();
			equal(await p.getByText('The slides window is closed').count(), 0);
			// no server from here on
			app.blocked.set(`/api/doc/${id}`, 502);
			try {
				await s.close();
				await p.getByText('The slides window is closed').waitFor();
				await look(p, 'closed');
				for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowRight');
				await at(p, '5.1');
				await p.evaluate(() => {
					const { present } = document.querySelector('[data-present]') as any;
					present.clock = {
						...present.clock,
						spent: [5000, 5000, 20000, 9000, 0],
						since: Date.now() - 40_000
					};
				});
				await button(p, 'End').click();
				await p.getByRole('heading', { level: 1 }).waitFor();
			} finally {
				app.blocked.delete(`/api/doc/${id}`);
			}
			// the times wait in the browser, and are sent the next time
			const kept = async () =>
				(await (await app.server.as(user)(`/api/doc/${id}/runs`)).json()) as {
					slides: { seconds: number }[];
				}[];
			equal((await kept()).length, 0);
			await p.reload();
			await until('the times are on the server', async () => (await kept()).length === 1);
			ok((await kept())[0].slides[4].seconds >= 40, 'the last slide has lost its time');
		}
	],
	[
		'pointer, pen and magnifier: the same place in both windows',
		async (page, app) => {
			const user = person(page, 'max');
			const id = await make(app, user, { 'main.typ': TALK });
			const p = await presenter(watched(page), app, user, id);
			const s = await open(p);
			await p.keyboard.press('3');
			await p.keyboard.press('Enter');
			await p.keyboard.press('l');
			await p.mouse.move(...(await middle(p, '[data-current]', 0.62, 0.47)));
			await s.locator('[data-pointer]').waitFor();
			deepEqual(await share(s, '[data-pointer]', '[data-slide]'), [0.62, 0.47]);
			deepEqual(await share(p, '[data-pointer]', '[data-current]'), [0.62, 0.47]);
			await look(p, 'pointer');
			// with the mouse on the projector
			await s.bringToFront();
			await s.mouse.move(...(await middle(s, '[data-slide]', 0.25, 0.75)));
			await until('the pointer moves', async () =>
				ask(p, (x) => Math.abs(x.pointer?.[0] - 0.25) < 0.01)
			);
			await p.bringToFront();
			await p.mouse.move(2, 2);
			await until(
				'it goes with the mouse',
				async () => !(await s.locator('[data-pointer]').count())
			);

			await p.keyboard.press('d');
			await button(p, 'Blue').click();
			const line = async (w: Page, where: string, y: number) => {
				await w.mouse.move(...(await middle(w, where, 0.3, y - 0.1)));
				await w.mouse.down();
				await w.mouse.move(...(await middle(w, where, 0.7, y + 0.1)), { steps: 8 });
				await w.mouse.up();
			};
			await line(p, '[data-current]', 0.4);
			await s.locator('[data-slide] path[vector-effect]').waitFor();
			deepEqual(await share(s, '[data-slide] path[vector-effect]', '[data-slide]'), [0.5, 0.4]);
			equal(await s.locator('[data-slide] path[vector-effect]').getAttribute('stroke'), '#1e6fd9');
			await s.bringToFront();
			await line(s, '[data-slide]', 0.6);
			await until(
				'two lines',
				async () => (await p.locator('[data-current] path[vector-effect]').count()) === 2
			);
			await look(p, 'pen');
			await p.bringToFront();
			await p.keyboard.press(`${mod}+z`);
			await until(
				'one line',
				async () => (await s.locator('[data-slide] path[vector-effect]').count()) === 1
			);
			// the steps have it too, the next slide hasn't, and it is there again
			await p.keyboard.press('ArrowRight');
			equal(await p.locator('[data-current] path[vector-effect]').count(), 1);
			await p.keyboard.press('Shift+ArrowRight');
			equal(await p.locator('[data-current] path[vector-effect]').count(), 0);
			await p.keyboard.press('Shift+ArrowLeft');
			equal(await p.locator('[data-current] path[vector-effect]').count(), 1);
			await p.keyboard.press('e');
			await until(
				'wiped',
				async () => !(await s.locator('[data-slide] path[vector-effect]').count())
			);

			await p.keyboard.press('m');
			await p.mouse.move(...(await middle(p, '[data-current]', 0.1, 0.2)));
			await p.mouse.down();
			await p.mouse.move(...(await middle(p, '[data-current]', 0.6, 0.5)), { steps: 5 });
			await p.mouse.up();
			await look(p, 'magnifier');
			const large = () =>
				s.evaluate(() => {
					const slide = document.querySelector('[data-slide]')!.getBoundingClientRect();
					const img = document.querySelector('[data-slide] [data-drawn]')!.getBoundingClientRect();
					return [
						img.width / slide.width,
						(slide.x - img.x) / img.width,
						(slide.y - img.y) / img.height
					].map((n) => Math.round(n * 100) / 100);
				});
			await until('it is large', async () => (await large())[0] === 2);
			deepEqual(await large(), [2, 0.1, 0.2]);
			// dragged on, by what is inside
			await p.mouse.move(...(await middle(p, '[data-current]', 0.3, 0.4)));
			await p.mouse.down();
			await p.mouse.move(...(await middle(p, '[data-current]', 0.4, 0.5)), { steps: 5 });
			await p.mouse.up();
			await until('it has moved', async () => (await large())[1] === 0.2);
			await look(s, 'large');
			await p.keyboard.press('Escape');
			await until('it is whole', async () => (await large())[0] === 1);
			equal(await ask(p, (x) => x.tool), 'magnifier');
			await p.keyboard.press('Escape');
			equal(await ask(p, (x) => x.tool), null);
		}
	],
	[
		'the times: a pause, reset and its undo, the end, and beside earlier talks',
		async (page, app) => {
			const user = person(page, 'nia');
			const id = await make(app, user, { 'main.typ': TALK });
			const as = app.server.as(user);
			const titles = [
				'Heat in thin plates',
				'Why plates?',
				'Thin plates',
				'Four materials',
				'Thank you'
			];
			const talk = (at: string, ...seconds: number[]) =>
				as(`/api/doc/${id}/runs`, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({
						id: crypto.randomUUID(),
						at,
						planned: 1200,
						slides: titles.map((title, i) => ({ title, seconds: seconds[i] }))
					})
				});
			equal((await talk('2026-12-17T19:58:00.000Z', 30, 60, 90, 60, 30)).status, 200);
			equal((await talk('2026-12-18T16:02:00.000Z', 20, 80, 70, 40, 20)).status, 200);
			const p = await presenter(watched(page), app, user, id);
			// (without Enter: a click anywhere else is enough, and the keys work)
			await p.getByLabel('Planned length in minutes').fill('4');
			await p.locator('[data-current]').click();
			await button(p, 'Earlier talks').waitFor();
			await p.keyboard.press('s');
			await p.getByText('left of 4:00').waitFor();
			await p.keyboard.press('ArrowRight');
			await p.keyboard.press('p');
			await p.getByText('Paused').waitFor();
			const still = await ask(p, (x) => x.total);
			await p.waitForTimeout(600);
			equal(await ask(p, (x) => x.total), still);
			await button(p, 'Go on').click();
			await until('it goes on', async () => (await ask(p, (x) => x.total)) > still + 0.3);
			await p.keyboard.press('r');
			await p.getByRole('button', { name: /^Start the time/ }).waitFor();
			await button(p, 'Undo').click();
			ok((await ask(p, (x) => x.total)) > still, 'the time is lost');
			await p.evaluate(() => {
				const { present } = document.querySelector('[data-present]') as any;
				present.clock = { ...present.clock, spent: [25000, 65000, 110000, 50000, 34000] };
			});
			const text = (await p.locator('[data-times]').textContent())!;
			ok(!/ahead|behind|last/i.test(text), 'a comparison during the talk');
			await button(p, 'End').click();
			await p.getByText('over the 4 minutes you planned, and').waitFor();
			match((await p.getByRole('heading', { level: 1 }).textContent())!, /^4:4\d$/);
			await p.getByText('Average of 2 talks').waitFor();
			const detail = p.getByRole('region', { name: 'Slide 3', exact: true });
			await detail.getByText('1:50').waitFor();
			await detail.getByText('1:20').waitFor();
			await p.getByText('1:50 instead of 1:20').waitFor();
			await look(p, 'after');
			await button(p, 'Last talk').click();
			await p.getByText('1:50 instead of 1:10').waitFor();
			await p.keyboard.press('ArrowRight');
			await p.getByRole('region', { name: 'Slide 4', exact: true }).waitFor();
			await button(p, 'All slides').click();
			// (not what is in a message that is just going)
			equal(await p.locator('div[role=listitem]').count(), 5);
			await look(p, 'all');
			await button(p, 'One line').click();
			await button(p, 'Nothing').click();
			await p.getByText('Longest').waitFor();
			await look(p, 'nothing');
			// an earlier one, and it can be deleted
			await p.getByTitle('Your talks').click();
			await p.getByRole('menuitem', { name: 'Thu 17 Dec' }).click();
			await p.getByRole('heading', { level: 1, name: '4:30' }).waitFor();
			await button(p, 'Delete this talk…').click();
			await button(p, 'Delete').click();
			await until('it is gone', async () => {
				const all = (await (await as(`/api/doc/${id}/runs`)).json()) as { at: string }[];
				return all.length === 2 && !all.some((r) => r.at.startsWith('2026-12-17'));
			});
			await button(p, 'Present again').click();
			await p.getByRole('button', { name: /^Start the time/ }).waitFor();
			equal(await spot(p), '1.1');
		}
	],
	[
		'without a package: from ⋯ or from the cursor, a note, and in one window',
		async (page, app) => {
			const user = person(page, 'ole');
			const paper = await make(app, user, { 'main.typ': '= A paper\n\ntext' });
			await page.goto(`${app.urlOf(user)}/d/${paper}`);
			await page.waitForSelector('.cm-content');
			await page.waitForTimeout(500);
			equal(await button(page, 'Present').count(), 0);
			await button(page, 'More').click();
			await page.getByRole('menuitem', { name: 'Present', exact: true }).waitFor();
			const id = await make(app, user, { 'main.typ': PLAIN });
			await page.goto(`${app.urlOf(user)}/d/${id}`);
			await button(page, 'Present').waitFor();
			await look(page, 'editor');
			await page.locator('.cm-line', { hasText: 'more' }).click();
			const command = async (name: string) => {
				await page.keyboard.press(`${mod}+p`);
				await page.getByRole('dialog').getByRole('combobox').fill(name);
				await page.keyboard.press('Enter');
			};
			await command('speaker note');
			await page.waitForFunction(() =>
				document.querySelector('.cm-content')!.textContent!.includes('<speaker-note>')
			);
			await page.keyboard.type('Say *this*');
			await page.waitForTimeout(700);
			const [p] = await Promise.all([
				page.waitForEvent('popup'),
				command('Present from this slide')
			]);
			watched(p);
			await p.locator('[data-current] [data-drawn]').waitFor();
			await p.getByText('Slide 2 of 3').waitFor();
			await p.locator('[data-notes] b', { hasText: 'this' }).waitFor();
			await button(p, 'Present here').click();
			await p.locator('[data-here] [data-slide] [data-drawn]').waitFor();
			await p.keyboard.press('ArrowRight');
			await at(p, '3.1');
			await until('it fills the screen', () => p.evaluate(() => !!document.fullscreenElement));
			// only what lies in that element can be seen, and that has no note
			ok(!(await p.locator('[data-here]').innerHTML()).includes('this'));
			await p.evaluate(() => document.exitFullscreen());
			await p.locator('[data-here]').waitFor({ state: 'detached' });
		}
	],
	[
		'a document that has no slides yet, and one too large to be kept in the tab',
		async (page, app) => {
			const user = person(page, 'uli');
			const id = await make(app, user, { 'main.typ': '#nothing-like-that' });
			const e = watched(page);
			await e.goto(`${app.urlOf(user)}/d/${id}`);
			await e.waitForSelector('.cm-content');
			const p = watched(await page.context().newPage());
			await p.goto(`${app.urlOf(user)}/d/${id}/present`);
			await p.getByText('There are no slides yet').waitFor();
			await e.evaluate((plain) => {
				const ws = (document.querySelector('[data-workspace]') as any).workspace;
				const text = ws.files[0].text;
				text.delete(0, text.length);
				text.insert(0, plain);
			}, PLAIN);
			await p.getByText('Slide 1 of 3').waitFor();
			// the first step starts the time; a reload without the copy stays at its slide
			await p.keyboard.press('ArrowRight');
			await at(p, '2.1');
			await p.waitForTimeout(500);
			await p.addInitScript(() => {
				for (const k of Object.keys(sessionStorage).filter((k) => k.startsWith('wolframe:talk:'))) {
					const { doc: _, ...rest } = JSON.parse(sessionStorage[k]);
					sessionStorage[k] = JSON.stringify(rest);
				}
			});
			await p.reload();
			await p.getByText('Slide 2 of 3').waitFor();
			equal(await ask(p, (x) => x.running), true);
			// signing out in another tab: nothing of it stays
			// (the page stays, so that one can look)
			await page.context().route('**/logout*', (r) => r.fulfill({ status: 204 }));
			await e.evaluate((user) => new BroadcastChannel('wolframe:signout').postMessage(user), user);
			await p.waitForTimeout(500);
			await p.evaluate(() => window.dispatchEvent(new Event('pagehide')));
			const left = await p.evaluate(() => [
				...Object.keys(sessionStorage).filter((k) => k.startsWith('wolframe:talk:')),
				...Object.keys(localStorage).filter((k) => k === 'wolframe:runs')
			]);
			deepEqual(left, []);
		}
	],
	[
		'with a second screen the slides window goes there by itself',
		async (page, app) => {
			const user = person(page, 'tom');
			const id = await make(app, user, { 'main.typ': PLAIN });
			// as Chrome has it, with two screens
			await page.addInitScript(() => {
				const own = { availLeft: 0, availTop: 0, availWidth: 1440, availHeight: 900 };
				const beamer = { availLeft: 1440, availTop: 0, availWidth: 1920, availHeight: 1080 };
				const w = window as any;
				Object.defineProperty(screen, 'isExtended', { value: true });
				w.getScreenDetails = async () => ({
					screens: [{ ...beamer, isPrimary: true }, own, beamer],
					currentScreen: null
				});
				const open = window.open.bind(window);
				w.open = (url: string, name: string, how: string) => ((w.how = how), open(url, name, how));
			});
			const p = await presenter(watched(page), app, user, id);
			await open(p);
			match(
				await p.evaluate(() => (window as any).how),
				/left=0,top=0,width=1440,height=900,fullscreen/
			);
		}
	],
	[
		'readers can present, others can’t, and a slides window alone shows nothing',
		async (page, app) => {
			const [owner, reader, stranger] = ['pia', 'rob', 'sam'].map((n) => person(page, n));
			const id = await make(app, owner, { 'main.typ': PLAIN });
			const r = await app.server.as(owner)(`/api/doc/${id}/member/${reader}`, {
				method: 'PUT',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ role: 'read' })
			});
			equal(r.status, 200);
			await presenter(watched(page), app, reader, id);
			const other = watched(await page.context().newPage());
			await other.goto(`${app.urlOf(stranger)}/d/${id}/present`);
			await other.waitForURL(/\/$/);
			await other.goto(`${app.urlOf(owner)}/d/${id}/slides`);
			await other.getByText('No talk is going on').waitFor();
			await look(other, 'alone');
		}
	]
]);
