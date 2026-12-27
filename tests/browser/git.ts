// Git, against a real server: `bun tests/browser/git.ts [firefox|chromium]`. With LOOK=<folder> also
// pictures of the states, in both themes.
import { deepEqual, equal, ok } from 'node:assert/strict';
import type { Page } from 'playwright-core';
import type { GitJob, GitRepo } from '../../src/lib/git.ts';
import { zip } from '../../src/lib/zip.ts';
import { gitServer } from '../git-server.ts';
import { run, type App } from './app-server.ts';

const git = await gitServer();
const kind = (page: Page) => page.context().browser()!.browserType().name();
const person = (page: Page, name: string) => `${name}-${kind(page)}`;
const button = (page: Page, name: string | RegExp) =>
	page.getByRole('button', { name, exact: typeof name === 'string' });
const win = (page: Page) => page.locator('[data-git]');
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const send = (body: unknown = {}, method = 'POST'): RequestInit => ({
	method,
	body: JSON.stringify(body),
	headers: { 'content-type': 'application/json' }
});

async function make(
	app: App,
	user: string,
	files: Record<string, string | Uint8Array>,
	title = 'Heat in thin plates'
) {
	const bytes = zip(
		Object.entries(files).map(([path, s]) => ({
			path,
			bytes: typeof s === 'string' ? new TextEncoder().encode(s) : s
		}))
	);
	const r = await app.server.as(user)(`/api/import?title=${encodeURIComponent(title)}`, {
		method: 'POST',
		body: bytes as Uint8Array<ArrayBuffer>,
		headers: { 'content-type': 'application/octet-stream' }
	});
	return ((await r.json()) as { id: string }).id;
}
const job = async <T>(app: App, user: string, path: string, body?: unknown) => {
	const j = (await (await app.server.as(user)(path, send(body))).json()) as GitJob<T>;
	equal(j.failed, undefined);
	return j.result as T;
};
/** Connected already, without the screens; with `first` committed and pushed. */
async function joined(app: App, user: string, base: string, first = true) {
	const there = git.repo();
	const r = (await (await app.server.as(user)(base, send({ url: there.url }))).json()) as GitRepo;
	git.letIn(r.key);
	await job(app, user, `${base}/test`, { fingerprint: r.fingerprint });
	if (first) {
		await job(app, user, `${base}/commit`, { message: 'First version' });
		await job(app, user, `${base}/push`);
	}
	return there;
}
const invite = (app: App, owner: string, id: string, user: string, role: string) =>
	app.server.as(owner)(`/api/doc/${id}/member/${user}`, send({ role }, 'PUT'));
const until = async (what: string, is: () => Promise<boolean> | boolean) => {
	for (let i = 0; i < 250; i++) {
		if (await Promise.resolve(is()).catch(() => false)) return;
		await new Promise((r) => setTimeout(r, 40));
	}
	throw new Error(`never: ${what}`);
};
const text = (page: Page) =>
	page.evaluate(`document.querySelector('[data-workspace]').workspace.files
		.map((f) => f.path + ':' + (f.text ?? 'blob')).join('|')`) as Promise<string>;
async function open(page: Page, app: App, user: string, id: string) {
	await page.goto(`${app.urlOf(user)}/d/${id}`);
	await page.locator('.cm-content').waitFor();
	await page.getByText('Saved', { exact: true }).waitFor();
	return page;
}
const type = async (page: Page, s: string) => {
	await page.locator('.cm-content').click();
	await page.keyboard.press(`${mod}+End`);
	await page.keyboard.type(s);
	await page.getByText('Saved', { exact: true }).waitFor();
};
const dot = (page: Page) => page.locator('header [data-dot]');
const look = async (p: Page, name: string) => {
	if (!process.env.LOOK) return;
	for (const scheme of ['light', 'dark'] as const) {
		await p.emulateMedia({ colorScheme: scheme });
		await p.waitForTimeout(300);
		await p.screenshot({ path: `${process.env.LOOK}/${kind(p)}-${name}-${scheme}.png` });
	}
	await p.emulateMedia({ colorScheme: 'light' });
};
const png = (n: number) =>
	Uint8Array.from([
		...Buffer.from(
			n === 1
				? 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
				: n === 2
					? 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
					: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
			'base64'
		)
	]);
const LINES = (at20 = '') =>
	`= The heat equation\n\nWe look at a thin plate.\n\nHere $a$ is the thermal diffusivity${at20}.\n\n#figure(\n  [Four materials],\n)\n\n== Boundary values\nOn the edge it is given.\n`;

await run([
	[
		'connecting: the address, the server, the key, and the first commit',
		async (page, app) => {
			const user = person(page, 'kim');
			const there = git.repo();
			const id = await make(app, user, { 'main.typ': '= Heat\n', 'ch2.typ': 'Two\n' });
			await open(page, app, user, id);
			equal(await page.locator('header').getByRole('button', { name: /^Git/ }).count(), 0);
			await button(page, 'More').click();
			await page.getByRole('menuitem', { name: 'Git…' }).click();
			await page.getByLabel('Address of the repository').fill('git@localhost:x/y.git');
			await look(page, 'con-1');
			await button(page, 'Continue').click();
			await win(page).getByRole('alert').getByText('public internet').waitFor();
			await page.getByLabel('Address of the repository').fill(there.url);
			await page.keyboard.press('Enter');
			await win(page).getByText('SHA256:').waitFor();
			await look(page, 'con-host');
			await button(page, 'It’s the right one').click();
			const key = await win(page).locator('[data-key]').innerText();
			ok(key.startsWith('ssh-ed25519 '), key);
			await look(page, 'con-key');
			await button(page, 'Test the connection').click();
			await win(page).getByRole('alert').getByText('doesn’t let this key in').waitFor();
			await look(page, 'con-fail');
			// away to add it, and back: it goes on where it was
			await page.keyboard.press('Escape');
			await win(page).waitFor({ state: 'detached' });
			git.letIn(key);
			await button(page, 'More').click();
			await page.getByRole('menuitem', { name: 'Git…' }).click();
			equal(await win(page).locator('[data-key]').innerText(), key);
			await button(page, 'Test the connection').click();
			await win(page).getByText('The repository is empty. Commit your 2 files').waitFor();
			await look(page, 'con-ok');
			await button(page, 'Go on to the first commit').click();

			await win(page).getByText('2 files').waitFor();
			equal(await win(page).locator('[data-row]').count(), 2);
			ok(await button(page, 'Commit').isDisabled());
			await page.getByLabel('Message').fill('First version');
			await look(page, 'win-commit');
			await page.keyboard.press('Enter');
			await win(page).getByText('Everything is committed').waitFor();
			await win(page).getByText('not pushed').waitFor();
			await dot(page).waitFor();
			await look(page, 'win-push');
			await button(page, 'Push').click();
			await win(page).getByText('Nothing to push').waitFor();
			await look(page, 'win-clean');
			deepEqual(there.files(), { 'main.typ': '= Heat\n', 'ch2.typ': 'Two\n' });
			await dot(page).waitFor({ state: 'detached' });
			// writing brings the dot, without the window
			await button(page, 'Close').click();
			await win(page).waitFor({ state: 'detached' });
			await type(page, 'More');
			await dot(page).waitFor();
			await look(page, 'bar-dot');
			await button(page, 'Git, something waits').click();
			await win(page).getByText('1 file', { exact: true }).waitFor();
		}
	],
	[
		'pulling: shown first, merged with what somebody is writing, and in the history',
		async (page, app) => {
			const [user, guest] = [person(page, 'lea'), person(page, 'max')];
			const id = await make(app, user, {
				'main.typ': LINES(),
				'refs.bib': '@book{a, title = {A}}\n',
				'notes.typ': 'Notes\n'
			});
			const there = await joined(app, user, `/api/doc/${id}/git`);
			await invite(app, user, id, guest, 'write');
			there.commit('Corrected the units', { 'main.typ': LINES(' at 20 °C'), 'notes.typ': null });
			there.commit('A new source', { 'refs.bib': '@book{b, title = {B}}\n' });
			await open(page, app, user, id);
			const other = await page.context().newPage();
			await open(other, app, guest, id);
			await type(other, 'Written by the guest.');
			await until('it arrives', async () => (await text(page)).includes('by the guest.'));

			await button(page, 'Git, something waits').click();
			await win(page).getByText('2 new commits').waitFor();
			await win(page).getByText('from Ana Berg').waitFor();
			await look(page, 'win-behind');
			await button(page, 'Pull…').click();
			await win(page).getByText('Pull 2 commits').waitFor();
			await win(page).getByText('changed, together with your changes').waitFor();
			await win(page).getByText('deleted', { exact: true }).waitFor();
			await look(page, 'pull');
			const before = await text(page);
			await button(page, 'Cancel').click();
			equal(await text(page), before);
			await button(page, 'Git, something waits').click();
			await button(page, 'Pull…').click();
			await win(page).getByText('Pull 2 commits').waitFor();
			// (they go on while this window is open)
			await other.locator('.cm-content').click();
			await other.keyboard.press(`${mod}+End`);
			await other.keyboard.type(' And more.');
			await button(page, 'Pull').click();
			await page.getByText('Pulled 2 commits. 3 files have changed').waitFor();
			await win(page).waitFor({ state: 'detached' });
			await look(page, 'pull-done');
			for (const p of [page, other])
				await until('both have everything', async () => {
					const t = await text(p);
					return (
						t.includes('at 20 °C') &&
						t.includes('by the guest. And more.') &&
						t.includes('{B}') &&
						!t.includes('notes.typ')
					);
				});
			await page.goto(`${app.urlOf(user)}/d/${id}/history`);
			await page.getByText('Before pulling from Git').first().waitFor();
		}
	],
	[
		'the same thing on both sides: a text, a file that is gone, two pictures',
		async (page, app) => {
			const user = person(page, 'nor');
			const id = await make(app, user, {
				'main.typ': LINES(),
				'notes.typ': 'Notes\n',
				'plate.png': png(1)
			});
			const at = `/api/doc/${id}/git`;
			const there = await joined(app, user, at);
			there.commit('Hers', {
				'main.typ': LINES(', measured at 20 °C'),
				'notes.typ': null,
				'plate.png': png(2)
			});
			await open(page, app, user, id);
			// ours, as somebody would do it
			await page.evaluate(() => {
				// eslint-disable-next-line @typescript-eslint/no-explicit-any
				const ws = (document.querySelector('[data-workspace]') as any).workspace;
				const text = (path: string) => ws.files.find((x: { path: string }) => x.path === path).text;
				const t = text('main.typ');
				t.insert(t.toString().indexOf('diffusivity') + 11, ' of the material');
				text('notes.typ').insert(6, 'Measure glass again\n');
			});
			await page
				.locator('input[aria-label="Upload files"]')
				.setInputFiles({ name: 'plate.png', mimeType: 'image/png', buffer: Buffer.from(png(3)) });
			await button(page, 'Replace').click();
			await until(
				'it is replaced',
				async () => (await page.getByRole('alertdialog').count()) === 0
			);
			await page.getByText('Saved', { exact: true }).waitFor();
			const before = await text(page);
			const pull = async () => {
				await button(page, /^Git/).click();
				await button(page, 'Pull…').click();
				await win(page).getByText('In 3 places both sides').waitFor();
				await look(page, 'pull-places');
				await button(page, 'Decide 3 places').click();
				await win(page).getByText('0 of 3 decided').waitFor();
			};
			await pull();
			const places = win(page).getByRole('navigation', { name: 'Places' }).getByRole('button');
			await places.filter({ hasText: 'main.typ' }).click();
			const [ours, theirs] = ['Wolframe', 'Git'].map((n) =>
				win(page).getByRole('region', { name: n, exact: true })
			);
			ok((await ours.locator('mark').allInnerTexts()).join('').includes('of the material'));
			ok((await theirs.locator('mark').allInnerTexts()).join('').includes('measured at 20 °C'));
			await theirs.getByRole('button', { name: 'Take this' }).click();
			await win(page).getByText('1 of 3 decided').waitFor();
			await look(page, 'conf-text');
			ok(await button(page, 'Pull').isDisabled());
			// cancelled: nothing has happened, on neither side
			await button(page, 'Cancel').click();
			await win(page).waitFor({ state: 'detached' });
			equal(await text(page), before);
			equal(there.log().length, 2);

			await pull();
			await places.filter({ hasText: 'main.typ' }).click();
			await button(page, 'Take both, one after the other').click();
			await places.filter({ hasText: 'notes.typ' }).click();
			await win(page).getByText('changed here, deleted in Git').waitFor();
			await ours.getByRole('button', { name: 'Take this' }).click();
			await look(page, 'conf-file');
			await places.filter({ hasText: 'plate.png' }).click();
			for (const s of [ours, theirs]) await s.getByRole('img').waitFor();
			await button(page, 'Keep both').click();
			await look(page, 'conf-pic');
			// somebody writes in the first place meanwhile: only that one is asked again
			await page.evaluate(() => {
				// eslint-disable-next-line @typescript-eslint/no-explicit-any
				const ws = (document.querySelector('[data-workspace]') as any).workspace;
				const t = ws.files.find((x: { path: string }) => x.path === 'main.typ').text;
				t.insert(t.toString().indexOf('of the material'), 'mostly ');
			});
			await button(page, 'Pull').click();
			await win(page).getByText('Somebody has just changed this here').waitFor();
			await win(page).getByText('2 of 3 decided').waitFor();
			await look(page, 'conf-new');
			await button(page, 'Take both, one after the other').click();
			await button(page, 'Pull').click();
			await page.getByText('Pulled 1 commit.').waitFor();
			await until('it is merged', async () => {
				const t = await text(page);
				return (
					t.includes('mostly of the material') &&
					t.includes('measured at 20 °C') &&
					t.includes('Measure glass again') &&
					t.includes('plate (2).png')
				);
			});
			// and what is there now can be committed and pushed
			await button(page, /^Git/).click();
			await page.getByLabel('Message').fill('Both');
			await page.keyboard.press('Enter');
			await win(page).getByText('Everything is committed').waitFor();
			await button(page, 'Push').click();
			await win(page).getByText('Nothing to push').waitFor();
			deepEqual(Object.keys(there.files()), [
				'main.typ',
				'notes.typ',
				'plate (2).png',
				'plate.png'
			]);
		}
	],
	[
		'one repository for all documents',
		async (page, app) => {
			const user = person(page, 'ole');
			const guest = person(page, 'pam');
			const id = await make(app, user, { 'main.typ': 'one\n' });
			await make(app, user, { 'main.typ': 'two\n', 'b.typ': 'b\n' }, 'Lab report 7');
			await invite(app, user, id, guest, 'write');
			const there = git.repo();
			await page.goto(app.urlOf(user));
			await button(page, 'More').click();
			await look(page, 'all-menu');
			await page.getByRole('menuitem', { name: 'Git for my documents…' }).click();
			await page.getByLabel('Address of the repository').fill(there.url);
			await look(page, 'all-1');
			await button(page, 'Continue').click();
			await button(page, 'It’s the right one').click();
			git.letIn(await win(page).locator('[data-key]').innerText());
			await button(page, 'Test the connection').click();
			await win(page).getByText('Commit the 2 documents').waitFor();
			await button(page, 'Go on to the first commit').click();
			await win(page).getByText('new, 2 files').waitFor();
			await page.getByLabel('Message').fill('Before the holidays');
			await look(page, 'all');
			await button(page, 'Commit').click();
			await win(page).getByText('of 2 documents').waitFor();
			await button(page, 'Push').click();
			await win(page).getByText('Nothing to push').waitFor();
			deepEqual(Object.keys(there.files()), [
				'Heat in thin plates/main.typ',
				'Lab report 7/b.typ',
				'Lab report 7/main.typ'
			]);
			// in one of them: only its own files
			await button(page, 'Close').click();
			await open(page, app, user, id);
			await button(page, 'Git').waitFor();
			await type(page, 'more');
			await button(page, 'Git, something waits').click();
			await win(page).getByText('this one in the folder').waitFor();
			await page.getByLabel('Message').fill('More of it');
			await look(page, 'win-shared');
			await button(page, 'Commit').click();
			await win(page).getByText('of 1 document', { exact: true }).waitFor();
			await win(page).getByRole('button', { name: 'More' }).click();
			await page.getByRole('menuitem', { name: 'A repository of its own…' }).waitFor();
			equal(await page.getByRole('menuitem', { name: 'Disconnect…' }).count(), 0);
			// a guest of the document knows nothing of it
			const other = await page.context().newPage();
			await open(other, app, guest, id);
			await other.waitForTimeout(500);
			equal(await other.locator('header').getByRole('button', { name: /^Git/ }).count(), 0);
			await button(other, 'More').click();
			await other.getByRole('menuitem', { name: 'History' }).waitFor();
			equal(await other.getByRole('menuitem', { name: 'Git…' }).count(), 0);
		}
	],
	[
		'the same place in two documents, and something newer in between',
		async (page, app) => {
			const user = person(page, 'tom');
			const ids: string[] = [];
			for (const title of ['One', 'Two'])
				ids.push(await make(app, user, { 'main.typ': 'v1\n' }, title));
			const there = await joined(app, user, '/api/git');
			there.commit('Hers', { 'One/main.typ': 'v3\n', 'Two/main.typ': 'v3\n' });
			for (const id of ids) {
				await open(page, app, user, id);
				await type(page, 'ours');
			}
			await page.goto(app.urlOf(user));
			await button(page, 'More').click();
			await page.getByRole('menuitem', { name: 'Git for my documents…' }).click();
			await button(page, 'Pull…').click();
			await button(page, 'Decide 2 places').click();
			await win(page).getByText('0 of 2 decided').waitFor();
			const git_ = win(page).getByRole('region', { name: 'Git', exact: true });
			await git_.getByRole('button', { name: 'Take this' }).click();
			await win(page).getByText('1 of 2 decided').waitFor();
			const places = win(page).getByRole('navigation', { name: 'Places' }).getByRole('button');
			await places.nth(1).click();
			const mine = win(page).getByRole('region', { name: 'Wolframe', exact: true });
			await mine.getByRole('button', { name: 'Take this' }).click();
			// somebody else commits, and looks there
			there.commit('Later', { 'One/new.typ': 'new\n' });
			await job(app, user, '/api/git/look');
			await button(page, 'Pull').click();
			await page.getByText('There is something newer').waitFor();
			await button(page, 'Decide 2 places').click();
			await win(page).getByText('2 of 2 decided').waitFor();
			await button(page, 'Pull').click();
			await page.getByText('Pulled 2 commits.').waitFor();
			const all: string[] = [];
			for (const id of ids) {
				await open(page, app, user, id);
				all.push(await text(page));
			}
			deepEqual(all.map((t) => t.replace(/ours|v1/g, 'mine').replace(/\n/g, ' ')).sort(), [
				'main.typ:mine mine',
				'main.typ:v3 |new.typ:new '
			]);
		}
	],
	[
		'who may do what, the name in commits, disconnecting',
		async (page, app) => {
			const [user, writer, reader] = ['quin', 'rea', 'sid'].map((n) => person(page, n));
			const id = await make(app, user, { 'main.typ': 'one\n' });
			const at = `/api/doc/${id}/git`;
			const there = await joined(app, user, at);
			await invite(app, user, id, writer, 'write');
			await invite(app, user, id, reader, 'read');
			const r = await page.context().newPage();
			await r.goto(`${app.urlOf(reader)}/d/${id}`);
			await r.getByText('You can only read').waitFor();
			equal(await r.locator('header').getByRole('button', { name: /^Git/ }).count(), 0);

			const w = await page.context().newPage();
			await open(w, app, writer, id);
			await open(page, app, user, id);
			await button(w, 'Git').click();
			await win(w).getByText('Everything is committed').waitFor();
			await win(w).getByRole('button', { name: 'More' }).click();
			equal(await w.getByRole('menuitem', { name: 'Disconnect…' }).count(), 0);
			await w.getByRole('menuitem', { name: 'Name for commits…' }).click();
			equal(await w.getByLabel('E-mail address').inputValue(), `${writer}@wolframe.invalid`);
			await look(w, 'name');
			const wide = (await win(w).boundingBox())!.width;
			ok(wide <= 440, `${wide}: ${await win(w).getAttribute('class')}`);
			await w.getByLabel('E-mail address').fill('no');
			await button(w, 'Save').click();
			await win(w).getByRole('alert').getByText('not an e-mail address').waitFor();
			await w.getByLabel('Name', { exact: true }).fill('Rea Writer');
			await w.getByLabel('E-mail address').fill('rea@example.org');
			await button(w, 'Save').click();
			await win(w).getByText('Everything is committed').waitFor();
			await button(w, 'Close').click();
			await type(w, 'two');
			await button(w, 'Git, something waits').click();
			await w.getByLabel('Message').fill('By a guest');
			await w.keyboard.press('Enter');
			await win(w).getByText('Everything is committed').waitFor();
			// the others hear of it
			await dot(page).waitFor();
			await button(w, 'Push').click();
			await win(w).getByText('Nothing to push').waitFor();
			await dot(page).waitFor({ state: 'detached' });
			equal(there.log()[0], 'Rea Writer <rea@example.org> By a guest');

			// the owner: what would be lost is said
			await type(page, 'three');
			await button(page, 'Git, something waits').click();
			await page.getByLabel('Message').fill('Not pushed');
			await page.keyboard.press('Enter');
			await win(page).getByText('Everything is committed').waitFor();
			await win(page).getByRole('button', { name: 'More' }).click();
			await look(page, 'win-more');
			await page.getByRole('menuitem', { name: 'Show the key…' }).click();
			await win(page).locator('[data-key]').waitFor();
			await button(page, 'Test the connection').click();
			await win(page).getByText('Everything is committed').waitFor();
			await win(page).getByRole('button', { name: 'More' }).click();
			await page.getByRole('menuitem', { name: 'Disconnect…' }).click();
			await page.getByText('1 commit isn’t pushed yet and will be lost').waitFor();
			await look(page, 'win-disc');
			await button(page, 'Disconnect').click();
			await win(page).waitFor({ state: 'detached' });
			for (const p of [page, w])
				await until(
					'the button goes',
					async () => !(await p.locator('header').getByRole('button', { name: /^Git/ }).count())
				);
			equal(there.log().length, 2);
		}
	],
	[
		'no connection, a narrow window, and closing it while it works',
		async (page, app) => {
			const user = person(page, 'tom');
			const id = await make(app, user, { 'main.typ': 'one\n' });
			const at = `/api/doc/${id}/git`;
			await joined(app, user, at);
			app.blocked.set(`${id}/git/look`, 503);
			await page.setViewportSize({ width: 700, height: 900 });
			await open(page, app, user, id);
			await type(page, 'two');
			await button(page, 'Git, something waits').click();
			await win(page).getByRole('alert').waitFor();
			await look(page, 'win-off');
			await page.getByLabel('Message').fill('Without the server');
			await page.keyboard.press('Enter');
			await win(page).getByText('Everything is committed').waitFor();
			app.blocked.delete(`${id}/git/look`);
			await button(page, 'Try again').click();
			await button(page, 'Push').waitFor();
			await look(page, 'win-narrow');
			const box = (await win(page).boundingBox())!;
			ok(box.width <= 700 - 30, String(box.width));
			// closed while it works: it goes on, and says so
			await button(page, 'Push').click();
			await page.keyboard.press('Escape');
			await dot(page).waitFor({ state: 'detached' });
		}
	]
]);
