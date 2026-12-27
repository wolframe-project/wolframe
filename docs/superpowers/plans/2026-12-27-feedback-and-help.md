# Feedback and help (between rounds 8 and 9)

## Context

Rounds 0 to 8 are live, and co-writers can join. Two things are missing: a way for them to say what is wrong or wanted, with enough context for the admins to understand it, and a way to find the features that can't be seen (right click, Ctrl+., Ctrl+J, `@` …). Markus wants both before round 9 (slides).

Markus's answers on 2026-12-27:

- **Help:** a searchable overview plus a short tour.
- **Copy of the document:** a tick, off at first, but **marked as highly recommended**. Without it the admins get only the lines the errors are about.
- **After sending:** one way. A thank you, and the admins have a list to tick off.
- **Notice for the admins:** in Wolframe only, nothing leaves the server.

"Admins" are the group `ADMIN_GROUP`, as for the archive. Without that variable nobody could read feedback, so the button isn't there.

## What it does

**1. Feedback button.** An icon beside ⋯ at the top of every page: documents, editor, history, the admin's pages, and a new error page (today that is SvelteKit's bare one). Also "Send feedback…" in quick open.

- The dialog: Problem / Idea / Other, one text field (its placeholder asks what they did, what happened and what they expected), and a picture that is pasted, dropped or chosen.
- **In the editor** the tick "Send a copy of this document along", with "Highly recommended" beside it and the reason: without it a problem often can't be found again; only the admins see it; it is deleted 30 days after the report is done.
- "What is sent along" can be opened and shows everything, word for word:
  - page, time, Wolframe's version, browser, window size, light or dark, language
  - in a document: title, role, open file and line, which windows are open (table, find), number of pages, saved or offline, errors and warnings with their lines
  - in the history: which version is shown
  - the last ten technical errors in this tab: exceptions, crashes of the compiler, requests that failed (address without what was searched for, and status)
- If sending fails, everything stays in the dialog. The text also survives a reload of the tab. Afterwards: "Thank you, the admins can see it now".

**2. The admins' list.** "Feedback" in the ⋯ menu of every page, with the number of reports nobody has opened yet, and a dot on ⋯. It leads to `/admin/feedback`:

- Open and Done, search, and for each: kind, beginning of the text, from whom, where, when.
- A report shows text, picture and context, with "Download the copy", "Done" / "Open again", "Delete…" and **"Copy as text"**: everything in one piece, to paste into an issue or give to Claude Code.

**3. Help in the editor.** A `?` icon beside it, F1, and "Help" in quick open. It opens a panel over the preview that stays open while writing, so that things can be tried out while reading about them. In a narrow window it lies over everything.

- A search field, then groups: getting around, writing, errors and tidying, tables and colours, long documents and sources, together and history, own packages. Each entry says in one or two sentences what it does and how, with its keys (Cmd on a Mac, Ctrl elsewhere). Who can only read sees only what they can use.
- At the top "Show me around", at the bottom "Something is missing or broken?", which opens the feedback dialog.

**4. Tour.** Seven stops, each a small card at the real thing, which is highlighted: file list and tabs with Ctrl+P · source with right click and Ctrl+. · pages and the jumps both ways · outline and finding in all files · Share · ⋯ with the history · the help button itself. Next, Back, Escape. It changes nothing in the document or the settings, and leaves out what isn't on the screen.

- It is offered once in each browser by a small card at the `?`: "New here? Show me around / No thanks". It never starts by itself and never takes the focus.

## Decisions

- **The copy is made in the browser** (`ws.zip(true)`), not on the server: it is exactly what the person saw, with edits that weren't sent yet and the packages it uses. Over 50 MB it can't go along, and the dialog says so.
- **One request, all or nothing:** a ZIP with `report.json`, the picture and the copy, through `api()`. No form data: behind the proxy SvelteKit could take it for a request from another site.
- **The server believes only what it can check:** user from the login, document only if `access()` says yes, title from the database. The rest is kept as text and only ever shown as text. Pictures are recognised by their first bytes (PNG, JPEG, WebP; no SVG), at most 10 MB.
- **Limits:** text 10,000 characters, context 100 KB, 10 reports per user and hour.
- **Picture and copy are blobs** in `DATA_DIR/blobs`, not in the database, or they would be in all 14 nightly backups. They are deleted 30 days after "Done", or at once with "Delete…", and are gone for good when the last backup that names them is gone, 14 days later. The text of a report stays until an admin deletes it.
- **Admins only change `feedback`**, never a document. Everybody else gets a 404. Downloading a copy is written to the log, as in the archive.
- No new dependency: tour and help are small components of our own.

## Database

New table `feedback`: `id, user, at, kind, text, doc, title, context` (JSON)`, picture, copy` (blob hashes)`, seen, done, done_by`. An older version of Wolframe runs on with it, but its nightly clean-up would delete pictures and copies. That goes into `MIGRATIONS.md`.

## Design artifact "Wolframe: feedback and help", light and dark

Nothing with a screen is built before Markus's OK.

- The top bars with the new icons: documents, editor, history, narrow window; the admin's dot
- Dialog: empty; filled in a document with the recommended tick; "What is sent along" open; with a picture; sending failed; document too large
- `/admin/feedback`: list, one report, no reports yet; the ⋯ menu with the number
- Help panel: at first, searching, nothing found, narrow window, for a reader
- Tour: the offer, two of the stops, the last one
- The error page

## Tasks

**1. Server** (while Markus looks at the design). `src/lib/server/feedback.ts`: take in, list, one, open, done, delete, tidy up at night (called in `hooks.server.ts` after the backup). Routes `POST /api/feedback`, and `/api/admin/feedback` with `[id]`, `[id]/picture`, `[id]/copy`, all through `needAdmin()`. In `db.ts` the table, and:
- `cleanBlobs()` also keeps the blobs of `feedback`. Old backups don't have that table.
- `reclaimBlob()` refuses them: knowing a hash must not bring somebody else's copy into a document.

**2. Context without screens.** `src/lib/trail.ts` remembers the last ten errors, fed by `api()`, the root layout and `#crash` in `client.svelte.ts`. `src/lib/feedback.svelte.ts` puts the context together; a page registers what it adds (editor, history). The version is the commit and day of the build, from `vite.config.ts` (`define`); without Git, as in the Dockerfile, only the day.

**3. Content of the help.** `src/lib/help.ts`: entries as data, searched with `find()` from `find.ts`, keys written with `mac` from `keys.ts`. A test compares it with the table of keys in the README, so that neither gets left behind.

**4. After the OK: screens.** `Feedback.svelte` (once, in `+layout.svelte`), `FeedbackButton.svelte` in the headers of `DocList`, `TopBar`, history and admin; `routes/+error.svelte`; `routes/admin/feedback/+page.svelte`; `AccountMenu.svelte` and `MoreMenu.svelte` for number and dot. The number comes with the page, and again when the tab is looked at, at most every five minutes.

**5. After the OK: help and tour.** `Help.svelte`, `Tour.svelte`, places marked with `data-tour`, F1 in `d/[id]/+page.svelte`, commands in `TopBar.svelte`. Whether the tour was offered is in `prefs`.

**6. Finish.** README, `MIGRATIONS.md`, CLAUDE.md (admin routes no longer only read; what `feedback` may hold; a new feature needs an entry in `help.ts`), `docs/design-feedback-help.md`, a line in the roadmap. All suites, one fresh reviewer agent as in the rounds before, one fix pass. Then ask before pushing and deploying.

**Order:** this plan to `docs/superpowers/plans/2026-12-27-feedback-and-help.md` → artifact → 1 to 3 while Markus looks at it → 4 and 5 after the OK → 6. Tests first, commits on `next`, scratch `DATA_DIR`.

## Review focus

1. Something is sent that the dialog didn't show, or the copy goes along without the tick.
2. Somebody who isn't an admin reads a report, picture or copy, or reports on a document they can't open.
3. Pictures and copies: deleted too early by the nightly clean-up, or never.
4. What was written is lost: signed out, offline, dialog closed by mistake, document closed meanwhile.
5. The help says something that isn't so: every entry is tried out once.
6. Help and tour while typing: no lost focus, no slower letters, no key taken from the editor.

## Verification

- `bun test`: each route as user, admin and nobody; limits; a picture that isn't one; a document without access; clean-up with an old backup that has no `feedback` table; a foreign hash can't be reclaimed; help against README.
- Browser, Firefox then Chromium, new `tests/browser/feedback.ts`: send from every page, with and without the tick, and compare what the admin sees with what the dialog showed; open the downloaded copy as a document and get the same error; signed out while sending; the number goes up and down; help by keyboard alone; the tour in a wide and a narrow window and as a reader; the offer comes once.
- The other browser suites and the typing benchmark, compared with round 8.
- Screenshots of every state in both themes, compared with the artifact.
