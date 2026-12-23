# Round 1: Solo Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Markus can write a thesis, a report or slides in Wolframe on his own server, behind Authelia, without ever losing text.

**Architecture:** A SvelteKit app without SSR. Each document is a `Y.Doc`; edits go up by POST into an append-only SQLite log and come down by server-sent events. The Rust core runs in one worker per open document; pages are patched into the preview.

**Tech Stack:** Bun, SvelteKit 3, Svelte 5, Tailwind 4, shadcn-svelte, CodeMirror 6, yjs, y-indexeddb, y-codemirror.next, fflate (ZIP), playwright-core; the core of round 0.

**Spec:** `docs/superpowers/specs/2026-12-23-wolframe-design.md`; speed: `docs/round-0.md`

## Global Constraints

- Work only in `../wolframe`, branch `next`. Local commits, nothing pushed. Commonplace is read, never changed.
- Everything through `nix develop -c`; bun only; all dependencies are devDependencies (adapter-bun bundles them).
- Browsers: Firefox first, then Chrome. Every browser check runs in both.
- Keystroke to painted page under 200 ms on the round 0 thesis in both, no main-thread block over 200 ms while typing.
- Every route on a document calls `access(user, doc)`; `null` answers 404.
- Production refuses to start without `PROXY_SECRET`. `DEV_USER` counts only outside production.
- Positions are UTF-16 offsets; paths in the core start with `/`, everywhere else they don't.
- Look: Commonplace's (monochrome, Inter, `⋯` menus, no native dialogs or pickers).
- Tests and dev servers use a scratch `DATA_DIR`, also `bun run build`.

**Later, not here:** the token routes and Commonplace (round 2); `@wolframe` packages (3); sharing, roles, cursors, history view and the admin's archive page (4). The tables are laid out for them now.

## Review Focus

1. The same document open in two tabs or on two machines, typing in both: both texts survive (Task 3).
2. Authelia's session ends while typing: the editor says so, nothing is lost, and it sends the rest after signing in (Task 4).
3. Two files end up with the same path (made offline on two machines): both stay reachable (Task 2).
4. A ZIP with `../` paths, a wrapping top folder, `__MACOSX`, or thousands of files: imported safely or refused with a reason (Task 5).
5. Closing the tab, or a server restart, right after typing: the last letters are there on reopening (Task 4).

## Files

| File | Responsibility |
|---|---|
| `src/hooks.server.ts` | identity, start check, nightly backup |
| `src/lib/server/db.ts` | schema, blobs, backup |
| `src/lib/server/access.ts` | `userOf()`, `access()`, `need()` |
| `src/lib/server/docs.ts` | documents, update log, snapshots, search text, live listeners |
| `src/lib/server/packages.ts` | Typst Universe cache and index |
| `src/lib/project.ts` | the `Y.Doc`'s shape, paths (shared by both sides) |
| `src/lib/zip.ts` | ZIP to files and back (shared) |
| `src/lib/sync.svelte.ts` | local copy, sending, receiving, status |
| `src/lib/core/{worker,client.svelte}.ts` | the core in its worker; compile loop |
| `src/lib/editor/{index,typst}.ts` | CodeMirror setup; completion, hover, colours, errors, jumps |
| `src/lib/components/{DocList,FileList,Editor,Preview,Problems,TopBar}.svelte` | the screen |
| `src/routes/…` | pages `/` and `/d/[id]`, and the API below |

API: `GET/POST /api/doc` (`?q=` searches) · `GET/PATCH/DELETE /api/doc/[id]` · `POST …/restore` · `POST …/copy` · `GET …/state?sv=` · `POST …/updates` · `GET …/events` · `POST …/blob` · `GET …/blob/[hash]` · `GET …/zip` · `POST /api/import` · `GET /packages/[ns]/[file]` · `GET /api/packages` · `GET /fonts/[file]`

---

### Task 1: App, identity, storage

**Files:** Create the SvelteKit setup, `hooks.server.ts`, `server/db.ts`, `server/access.ts`, `tests/access.test.ts`. Copy from Commonplace: `layout.css` tokens, `components/ui` (only what's used), `choice.svelte.ts` + `ChoiceDialog`, `bindKeys()`, prettier/eslint config.

**Produces:**
- `userOf(req: Request): { name: string; display: string } | null`
- `type Role = 'owner' | 'write' | 'read'`; `access(user: string, doc: string): Role | null`; `need(event, role: Role): string` (the user; throws 404, or 403 if the role is too low)
- `db`, `DATA_DIR`, `putBlob(doc: string, bytes: Uint8Array): string` (SHA-256 hex), `blobPath(hash: string): string`, `backup(): string`

Schema: the design's tables plus `documents.deleted` and `doc_blobs(doc, hash)`. A blob is only served through a document it was uploaded to or copied into, so knowing a hash isn't enough. `documents.main` is a file id, so renaming the main file changes nothing.

- [ ] **Tests**, in `tests/access.test.ts`:
  - no `X-Proxy-Secret`, a wrong one, or no `Remote-User` → `userOf()` is `null`; both right → the name
  - `DEV_USER` is used in development and ignored with `NODE_ENV=production`
  - `bun ./build` in production without `PROXY_SECRET` exits with a code other than 0 and names the variable
  - `access()` for owner, `write`, `read`, a stranger (`null`), an unknown document (`null`); a document in the trash: only its owner
  - `blobPath('../x')` throws; `backup()` keeps the newest 14; a blob referred to only by a kept backup survives the clean-up, one referred to by nothing goes
- [ ] Run them (fail), implement, run them (pass)
- [ ] CSP in `vite.config.ts`: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; frame-ancestors 'none'`. `bun run check && bun run build` pass
- [ ] Commit

### Task 2: The document's shape and its log

**Files:** Create `project.ts`, `server/docs.ts`, `tests/project.test.ts`, `tests/docs.test.ts`.

**Produces:**
- `type FileEntry = { id: string; path: string; text?: Y.Text; blob?: string }`; `files(doc: Y.Doc): FileEntry[]`, `addText(doc, path, text): string`, `addBlob(doc, path, hash): string`, `rename(doc, id, path)`, `renameFolder(doc, from, to)`, `removeFile(doc, id)`
- `cleanPath(p: string): string | null`: NFC, no empty, `.` or `..` parts, no backslash or control characters, at most 200 characters
- `create(user, title, fill?: (d: Y.Doc) => void): string`, `append(doc, user, update: Uint8Array): number | null` (sequence number, `null` = nothing new), `state(doc, sv?: Uint8Array): { update: Uint8Array; seq: number }`, `listen(doc, fn): () => void`, `list(user)`, `find(user, q)`

The Yjs map is `files`: id → `Y.Map { path, text }` or `{ path, blob }`. Same path twice: the smaller id keeps it, the other is shown as `name (2).typ`, worked out in `files()` so every client agrees.

`append()` applies the update to the document in memory and stores it only if that changed something, so sending twice adds nothing. Bytes that aren't a Yjs update answer 400 and change nothing. A snapshot is made after 5 idle minutes; updates stay. The search text is written at most every 2 seconds per document.

- [ ] **Tests**: `cleanPath` (`a/b.typ` ok; `../a`, `/a`, `a//b`, `a\b`, `` → `null`); same path twice gives the same names on two merged docs; append twice → second `null`; garbage bytes refused and the text unchanged; snapshot + later updates = all updates; after reopening the database `state()` gives the same text; `find()` finds a word inside a file, not in another user's documents, and escapes HTML in snippets
- [ ] Run (fail), implement, run (pass), commit

### Task 3: Document routes and live updates

**Files:** Create the `/api/doc…` routes above except ZIP; `tests/routes.test.ts` (against `bun ./build` on a free port).

`…/updates` takes raw bytes, up to 20 MB, and answers `{ seq }`. `…/events?after=<seq>&client=<id>` first sends what was missed, then live updates as base64 with `id: <seq>`, not those of the same `client`; a comment every 30 seconds; it ends after 5 minutes so that the reconnect passes Authelia. DELETE = trash for 30 days, then removed for good by the nightly job. Copy = current files and blobs, without history.

- [ ] **Tests**:
  - table of every route × (owner, `write`, `read`, stranger, not signed in) with the expected status; a stranger gets 404 everywhere
  - two clients send different edits at once: both end with the same text holding both edits
  - reconnecting with `after` gets exactly what was missed, also after a server restart
  - trash: gone from the list, restorable, removed after 30 days
- [ ] Run (fail), implement, run (pass), commit

### Task 4: Never losing text

**Files:** Create `sync.svelte.ts`, `tests/sync.test.ts` (with `fake-indexeddb`).

**Produces:** `openDoc(user: string, id: string): Sync` with `doc: Y.Doc`, `status: 'saved' | 'saving' | 'offline' | 'signin' | 'refused'`, `close()`.

- Local copy in IndexedDB under `<user>:<doc>`, with a stored `dirty` flag: set with each local edit, cleared when the server has confirmed everything. Comparing state vectors isn't enough, since they don't show deletions.
- Edits are sent merged, 300 ms after the last one and at least every 2 s; one request at a time.
- On opening and reconnecting: fetch `state?sv=<ours>`, then send the diff against the server's state vector.
- Requests use `redirect: 'manual'`: a redirect or 401 means `signin` (a button opens the sign-in in a new tab; back on the tab it tries again). 403/404 means `refused`: read-only, and the text can be downloaded as a ZIP or saved as a new document.
- Failures retry after 1, 2, 4 … 30 s, and at once on `online` or when the tab gets the focus.
- Signing out deletes copies that aren't dirty and asks about the others.

- [ ] **Tests** with a fake server that drops, delays, repeats and refuses at random (seeded, 200 rounds): both sides end equal; a deletion made offline arrives; edit + `close()` before sending → reopening sends it; 302 → `signin` and nothing lost; 404 → `refused` with the text still in `doc`; another user on the same browser gets no copy
- [ ] Run (fail), implement, run (pass), commit

### Task 5: Packages, fonts, ZIP

**Files:** Create `server/packages.ts`, `zip.ts`, their routes, `tests/packages.test.ts`, `tests/zip.test.ts`.

**Produces:** `unzip(bytes: Uint8Array): { path: string; bytes: Uint8Array }[]` (throws an `Error` with a readable reason), `zip(files): Uint8Array`, `guessMain(paths: string[]): string | null` (`main.typ`, else the only `.typ` at the top, else the first).

- Packages: only `preview`, name `[a-z0-9-]+`, version `\d+\.\d+\.\d+`, else 404. Downloaded to a `.part` file, then renamed; two requests at once download once; no answer from Universe → 502, not cached. The index is refreshed daily and an old one is used if that fails.
- Fonts: every file of typst-assets v0.15.1 `files/fonts`, from a fixed list, kept in `DATA_DIR/fonts`.
- ZIP: paths through `cleanPath()`; one wrapping folder is removed; `__MACOSX` and `.DS_Store` are skipped; at most 2,000 files and 200 MB unpacked. `.typ .bib .csv .json .yaml .yml .toml .txt .md .xml .csl` that are valid UTF-8 become text, the rest blobs.

- [ ] **Tests**: one test per rule above; ZIP out and in again gives the same files, umlauts in names included
- [ ] Run (fail), implement, run (pass), commit

### Task 6: The core in the app

**Files:** Create `core/worker.ts`, `core/client.svelte.ts`; extend `scripts/build-core.sh` to put a hashed `.wasm` where Vite serves it.

**Produces:** `openCore(doc: Y.Doc, main: () => string): Compiler` with reactive `pages: { width; height; hash }[]`, `problems: Diagnostic[]`, `busy`, and `svg(page)`, `pdf()`, `complete()`, `hover()`, `definition()`, `highlight()`, `fromClick()`, `fromCursor()`, `close()`.

- Yjs text events become `edit()` calls. Edits made during a compile are collected and go in together, so typing never queues up compiles.
- Editor questions carry a text version; an answer to an older one is dropped.
- With errors, `pages` keeps the last good ones.
- Fonts in the document are added. The core can't remove one, so that starts a new worker; so does a crash (at most 3 times a minute, then the reason is shown).

- [ ] **Browser test** (`tests/browser/core.ts`, Firefox and Chromium): 300 random edits in several files, emoji included; after them `core.text(path)` equals the `Y.Text` of each file; an error keeps the pages; a font added and removed; a package import works
- [ ] Commit

### Task 7: Editor and preview

**Files:** Create `editor/index.ts`, `editor/typst.ts`, `Editor.svelte`, `Preview.svelte`, `Problems.svelte`, `src/lib/patch.ts` (from `bench/page.ts`), `tests/browser/editor.ts`.

- Editor: `yCollab` with its undo (own edits only), search, brackets, folding, line wrapping, Typst colours from `highlight()` for the visible part, completion, hover, wavy lines under errors. Ctrl/Cmd+click opens the definition, in another file too.
- Preview: a box per page in its right size from the start; only pages in view ± 1 have their SVG. Each page sits in its own shadow root, so ids of one page can't refer to another's. Pages change only through `patch()`. Zoom: fit width (default), and + / −.
- Click in the preview → that place in the text. Ctrl/Cmd+J → the cursor's place in the preview. Links open only for `http(s)` and `mailto`, in a new tab with `noopener`.

- [ ] **Browser test**, both browsers: typing changes the page; after each of 60 edits the patched page equals one drawn afresh; error shows with file and line, clicking goes there; completion of `#ima`; both jumps; a `javascript:` link does nothing; undo doesn't touch edits from a second tab
- [ ] **Speed**: `bench/run.ts` measures the real editor with the round 0 thesis and deck in both browsers. Typing meets the limits above; add the numbers to `docs/round-0.md`. If it doesn't, stop and find out why before going on
- [ ] Commit

### Task 8: Document list, file list, top bar

**Files:** Create `DocList.svelte`, `FileList.svelte`, `TopBar.svelte`, the pages, `tests/browser/app.ts`.

- `/`: documents by last edit, search over titles and text, New (blank, copy of a document, ZIP by button or drop), `⋯` per row: rename, copy, download, delete; the trash behind a disclosure.
- Files: tree by path; new file/folder, rename (F2), move by dragging, upload by button or drop, "Use as main file", delete. A picture or PDF opens as a preview, and its menu inserts `#image("…")` at the cursor. An existing name on upload asks: replace or keep both.
- Top bar as in the design without Share; `⋯`: download as ZIP, document settings, sign out (`AUTHELIA_URL/logout`). Panes resize, and their widths are remembered per browser. Keys: Ctrl/Cmd+S says that everything is saved already.
- PDF: made in the worker, named after the title.

- [ ] **Browser test**, both browsers: new document → write → add picture → use it → PDF starts with `%PDF`; rename the main file and it still compiles; ZIP out and in; delete and restore; reload directly after typing keeps the last letters; 401 from the server while typing shows the sign-in button, and everything arrives afterwards
- [ ] Look at screenshots of both pages, light and dark, in Firefox; fix what looks off
- [ ] Commit

### Task 9: Deployment

**Files:** Create `Dockerfile` (stages: Rust core, Bun build, slim runtime), `docker-compose.yml`, `README.md`, `CLAUDE.md`, `MIGRATIONS.md`.

- README: NPM and Authelia setup as in Commonplace with `X-Proxy-Secret`, no buffering for `…/events`, all variables; in bold, **before the first co-writer: limit every other Authelia rule to yourself**, with the exact rule (`subject: 'user:<you>'`).
- `core.wasm` is served compressed (brotli and gzip made at build time) and cached for good under its hashed name.

- [ ] `docker build`, start the container with a scratch volume and a secret: healthy, 401 without the secret, the app loads with it. If Docker isn't available here, report that as not tested
- [ ] All checks once more: `cargo test`, `bun run check`, `bun test`, `bun run build`, the browser tests in both browsers
- [ ] Commit, then a review of the whole branch, and report to Markus
