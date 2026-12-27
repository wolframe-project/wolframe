# Wolframe

Typst editor: SvelteKit (client-side only) + Bun + SQLite, Typst as WASM in a worker, Yjs for the text. Design and plans are in `docs/superpowers/`, the approved look in `docs/design-round-1.md` to `docs/design-round-9.md` and `docs/design-feedback-help.md`, `docs/design-git.md`.

Run everything through `nix develop -c …`. Only bun, all dependencies are devDependencies (the build bundles them). Checks are listed in `README.md`.

## Rules

- **New or changed screens, dialogs and states go into the design artifact first and need Markus's OK** (`docs/design-round-1.md`).
- Every document route calls `need()` or `access()` (`server/access.ts`), nothing else decides who may do what. `documents.owner` is a user or `team:<id>`; an admin of the team counts as `owner`. After a change of roles call `recheck()` (`server/events.ts`), or open streams go on. `access(…, true)` also lets members use what is in the trash: only for imports. No access and no such document give the same 404. The routes for Commonplace (`server/token.ts`) check only their token, show only what the named user can open, and only read.
- `updates` is append-only. Only two things take something from it: the purge of the trash after 30 days, and `forgetOld()` (`server/history.ts`) when `HISTORY_DAYS` is set, which merges old edits and first checks that the document stays the same.
- Old text is only for who can write: history routes ask `need(…, 'write')`, and the event stream gives readers no edits older than a minute.
- The admin routes (`server/admin.ts`, `ADMIN_GROUP`) are the one exception to `access()`: they only read documents and change nothing but `feedback`, and for anybody else they are a 404.
- Nothing is sent with feedback that its dialog doesn't show: what it shows and what is sent is the same object (`along` in `feedback.svelte.ts`). Text of the document only as the lines with errors, or as the copy with its tick. Admins only ever see it as text.
- A new feature that can't be seen at once gets an entry in `src/lib/help.ts`, and its keys a line in the README: `tests/help.test.ts` compares them.
- Notes, times and messages are only for who presents: the slides window (`d/[id]/slides`) gets pages, images, strokes and the pointer (`FromPresenter` in `stage.ts`), nothing else, and `+layout.svelte` shows no toast or dialog there. `runs` are only ever the user's own.
- A release (`releases`) is never changed or deleted, and outlives its document. Only `src/lib/server/own.ts` decides who gets which package, with `reach.ts` for where it may be used: the importing document counts (`?doc=`), not who reads it. What it has used (`uses`) it keeps. Not there, not released and not yours give the same 404.
- Nobody reaches a repository except through `way()` (`server/git/act.ts`): one document's is for who can write in it, the one with all documents only for whom `decides()` says so; readers see nothing of Git. An address goes through `address()` and `ipOf()`, `git` and `ssh` run only through `server/git/run.ts`. A private key never leaves `DATA_DIR/git`.
- Wolframe never forces a push, and a pull changes nothing until every place is decided.
- Changes of the database or of the shape of a document go into `MIGRATIONS.md`.
- Tests, dev servers and builds get a scratch `DATA_DIR`.
- Firefox first, then Chrome: every browser test runs in both.

## Where things are

- `core/`: Rust. `src/lib.rs` is the compiler, `wasm.rs` its JavaScript side. Paths start with `/`, positions are UTF-16.
- `core/src/ide.rs`: what the editor asks (completion, hover, parameters, headings); `docs.rs` reads documentation, Typst's own and tidy's `///`, into a small tree.
- `src/lib/editor/`: `docs.ts` draws documentation, `hints.ts` the parameters, `paste.ts` + `convert.ts` what is pasted, `write.ts` bold, italic and Enter.
- `core/src/names.rs` finds what a name means (rename, paths of moved files), `prose.rs` what is text (outline, words), `spell.rs` checks it. `src/lib/editor/naming.ts` and `spelling.ts` are their side in the editor, `spot.ts` keeps a place while others write.
- `core/src/tidy.rs` tidies the source (typstyle), `fixes.rs` knows ways out of errors, `colours.rs` finds colours, `table.rs` reads a table as a grid of cells and works out every change of it. Their sides in the editor: `format.ts`, `fixing.ts`, `colours.ts`, `menu.ts` (right click, `TextMenu.svelte`).
- `src/lib/table.svelte.ts` + `TableEditor.svelte`: the table window. All logic about a table's text is in `table.rs`; the window only says what to do and finds its cells again by their place in the shared text, never by their number. The edits of `table.rs` go into the text as they are: compared again letter by letter, a new row gets the brackets of the cell somebody writes in. `tests/table.test.ts` has two people in one table without a browser.
- What functions in a table make (`made()` in `table.rs`) costs a compile each, so it is kept as long as the text around the table is the same.
- `src/lib/across.ts`: changes in several files. Always through `step()` of the workspace (`steps.ts`), which undoes them as one. `Outline.svelte`, `FindAll.svelte` and `Sources.svelte` are the screens.
- `src/lib/bib.ts` reads and writes `.bib` files; `server/sources.ts` asks Crossref: only signed-in users, limited, a fixed address.
- `src/lib/project.ts`: the shape of a document (files by id, `path` and `text` or `blob`; `words` that are spelt right), for browser and server.
- `src/lib/server/namespace.ts`: whose packages are called `@markus/…`. Given once, never changed. `name` is `markus/sheet` in `packages`, `releases` and `own.ts`, but `sheet` in `typst.toml` and `manifests`.
- `src/lib/package.ts`: what both sides know about own packages; `server/manifest.ts` reads `typst.toml`, `server/own.ts` finds and releases them.
- `src/lib/sync.ts`: keeps browser, IndexedDB and server equal. `src/lib/server/docs.ts` is the other side.
- `src/lib/core/client.svelte.ts`: keeps the worker equal to the `Y.Doc`, one compile at a time.
- `src/lib/workspace.svelte.ts`: one open document; the components in `src/lib/components` work on it.
- `src/lib/tabs.ts` + `Tabs.svelte`: the tabs. Setting `ws.open` is the one way to open a file, and tells them. `QuickOpen.svelte` and the ⋯ menu share the list of commands in `TopBar.svelte`.
- `src/lib/server/history.ts`: versions, worked out from `updates` each time; only names and goings back are stored (`marks`). `src/lib/past.svelte.ts` is to `/d/[id]/history` what `workspace.svelte.ts` is to a document; `src/lib/history.ts` changes a document back.
- `src/lib/here.ts` + `server/here.ts`: who has a document open, and where. Only in memory; names come from the server.
- `src/lib/feedback.svelte.ts` + `Feedback.svelte`: the feedback dialog, once in `+layout.svelte`. A page says what it is with `hereIs()` (`about.ts` puts it together), `trail.ts` remembers the tab's last errors. `report.ts` is what both sides know, `server/feedback.ts` keeps it, `/admin/feedback` shows it.
- `src/lib/help.ts` + `Help.svelte`: the help; `Tour.svelte` goes to the places marked with `data-tour`.
- `core/src/slides.rs` finds slides, steps and notes. `src/lib/present.svelte.ts` is to `/d/[id]/present` what `workspace.svelte.ts` is to a document: it freezes the document, draws all pages at the start and tells the slides window (`stage.ts`: what both say; `talk.ts`: going on and the keys; `times.ts`: time per slide; `drawn.ts`: pages and their shared images; `screens.ts`: where the window goes). The components are in `components/talk`. `unsent.ts` keeps times the server doesn't have yet.
- `src/lib/server/git/`: `repo.ts` does what the buttons say, `tree.ts` makes files of a document into a Git tree, `merge.ts` merges both sides, `objects.ts` reads and writes Git's objects, `store.ts` the tables, `act.ts` the routes and what takes longer than a request. `src/lib/git.ts` is what both sides know, `git.svelte.ts` + `components/git/` the window.
- `src/lib/library.svelte.ts` + `DocList.svelte`: the documents page. `placeOf()` says whether a document is the user's, shared with them, or a team's.

## Good to know

- `core/pkg` isn't in git: `bun run core` before the first build.
- SvelteKit answers 403 to POST, PUT, PATCH and DELETE without a `content-type`: use `api()` from `src/lib/api.ts`.
- `Y.UndoManager` for the editor needs `trackedOrigins: new Set()`, or it also undoes what others typed.
- Documentation is written by packages and co-writers: only `textContent`, and only http(s) links.
- A tooltip whose `create` is a new function is made anew, and a field in it loses the focus (`paste.ts`).
- Firefox gives a made-up `ClipboardEvent` no data: tests define `clipboardData` on a plain event.
- A compile that changes no page hardly ages Typst's cache (`QUIET` in `core/src/lib.rs`), or the next letter lays out everything again. A replacement must reach the core as one edit for the same reason.
- A package that isn't released is the document as it is now: the answer has the header `x-working-copy`, and open documents ask for it every 3 seconds (`#lookNow` in `client.svelte.ts`).
- Pages are changed in place (`src/lib/patch.ts`): replacing them froze Firefox for half a second.
- Leaving a page: Chromium ends the event stream first and throws away IndexedDB's last writes. `Sync.leaving` therefore sends without asking and also writes to `localStorage`.
- What a tool changes for the writer goes through `ws.change()` with `edits()` (`src/lib/edits.ts`): one Ctrl/Cmd+Z, and only the letters that differ, or the cursors of others jump.
- A fix is worked out again before it is applied (`current()` in `fixing.ts`): the text may have changed since.
- A half-written cell is never sent to the document; it is a draft in the table window, and merged when somebody else changes the same cell.
- On a Mac Shift+Alt+F arrives as another letter: caught by `keyCode` in `Editor.svelte`.
- `step()` isn't known to the editor's own undo: Ctrl/Cmd+Z is caught in `d/[id]/+page.svelte` when a step is next. Steps are only taken back in their order: an older one under a newer one would write garbage. A file a step has made only goes if nobody else has written in it (`Ground`).
- What Crossref answers is foreign text: only `entry()` in `bib.ts` may turn it into BibTeX.
- The word that is being written isn't marked as wrong, and outline and spelling wait for a pause: neither may slow down typing.
- Going back is chosen on the history's page but done by the document's page (`doLater`/`takeLater`): there it can be undone.
- The history has one compiler for all versions: its document is made equal to the version (`become`), so only what differs is laid out.
- A cursor is sent only after the text it stands in, or the others can't place it (`#moved` in `sync.ts`).
- Only the copy of someone's own document brings back what the server has lost (`#orphaned`): `state` says `own`. A removed team admin's must not.
- Blobs are kept by three tables: `doc_blobs`, `releases` and `feedback`. `cleanBlobs()` and `reclaimBlob()` (`server/db.ts`) must know every one, or a blob is deleted, or handed to whoever knows its hash.
- What the browser asks the server for past `api()` goes through `noted()` (`trail.ts`), so that feedback shows what failed.
- The browser tests start with the tour already offered (`app-server.ts`).
- Git's truth is the database (`repos.head`, `repos.remote`, `repo_points`: which document and which file is what in a commit); the refs only keep `gc` from deleting. A renamed file is known by its id here, and by `followed()` (`tree.ts`) there, which leaves open what it can't tell: a wrong guess would put a change into the wrong file.
- A pull is worked out from a copy of the document and appended as an edit: what is typed meanwhile is merged by Yjs. The key of a place is made of its contents, so a choice still fits after somebody has written elsewhere.
- Files whose name starts with a dot are never committed or pulled: a workflow in `.github` would run with the owner's rights.
- `tests/git-server.ts` is a real `sshd`; `tests/git-random.test.ts` lets both sides change things at random (`SEED=`, `ROUNDS=`).
- Slides: once drawn, nothing during a talk may need the server, the compiler or the editor's tab.
- Firefox needs half a second for each megabyte of images inside an SVG, on every page: slides share theirs (`drawn.ts`). Before believing a slow time in Firefox, measure an empty page and the version before: macOS sometimes runs the test browser at background priority, four times slower.
- The content security policy is in `vite.config.ts`; the browser tests fail when it blocks something.
- `sed` inside `nix develop` may be GNU's, outside it is the Mac's.
