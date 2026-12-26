# Wolframe, restarted: a collaborative Typst editor beside Commonplace

## Context

Markus started Wolframe (self-hosted, collaborative Typst editor) in 2025 and wants it back, connected to Commonplace. It is for writing **assignments and reports, theses and papers, and slides**, alone and with **a few known people**, and for keeping **own Typst packages** that other documents import.

Commonplace is single-user: whoever passes Authelia can reach mail, calendar and notes. So the editor becomes a service of its own, and co-writers never touch Commonplace.

**Decided by Markus**
- Co-writers: a few known people, each with their own login
- A separate service, not a Commonplace module that holds the documents
- In Commonplace: a tile, documents in the search, and documents belonging to projects
- The Rust core (`wolframe-typstcore`) is revived now, not typst.ts
- **Authelia in front of it provides the accounts**; Wolframe has no login, registration or passwords
- Own packages have a **namespace for each user, `@markus/…`** (until 2026-12-24: `@wolframe/…` for all)
- The code lives in `../wolframe`
- Browsers: **Firefox first, then Chrome**. Safari and the iPad are not a goal
- Commonplace's search finds titles **and the text inside documents**
- History is kept forever, or for `HISTORY_DAYS` (named versions and releases always), so co-writers can also read text that was deleted earlier. Readers can't
- The admin can get any document, but **only as a compressed archive to download**: no opening, editing or taking over

**Proposed by Claude (veto while reading)**
- Fresh start in the Wolframe repo on Commonplace's stack; Monaco, Postgres, Drizzle and better-auth go
- A document is one item containing its files, and is the unit of sharing
- Everyone Authelia lets in may create documents; the admin's only extra right is the archive download
- The namespace is one for the whole server: `wolframe`
- "Release" freezes a package version, for the documents its owner chooses; before that, only people the package is shared with can use it

**Not goals**: public links, accounts or passwords of its own, a visual (WYSIWYG) editor, Git sync, an iPad app. (Comments were on this list until 2026-12-26; they and all that comes after round 5 are in `2026-12-26-roadmap.md`.)

**It has failed if** typing feels slow in a thesis, text is ever lost, or a co-writer can see a document that wasn't shared with them.

## Approaches considered

| | Trade-off |
|---|---|
| One item in Commonplace holding its files | Least new infrastructure, but guests on the server that holds the mail |
| Folders in the notes tree | One tree, but unclear sharing boundary and the largest change to Commonplace |
| **Separate service (chosen)** | Strongest separation; costs its own storage, search, backup and deployment |

## Shape

```
Browser                          Wolframe server (Bun, SQLite)       Commonplace
CodeMirror ⇄ Y.Doc ── POST ────▶ access check → update log           module "typst"
   │          ▲ └──── SSE ◀───── other people's edits, cursors       GET /api/list (token)
   ▼          │ IndexedDB copy   text projection → FTS, backup       → docs `typst_docs`
Worker: Rust core (WASM)         /packages (Universe cache, own ones)
   → pages (SVG, patched into the page), errors, completion, PDF
```

**Repo**: `wolframe-project/wolframe`, new branch `next` from an empty tree (`dev` stays as it is). **All work happens in `../wolframe`**, i.e. `/Users/markushamacher/Documents/Programmierung/Personal/wolframe`, beside `commonplace`. The core moves in as `core/`, so one commit covers both sides of its interface. Commonplace code that is copied over (AGPL) goes into this MIT repo by Markus's decision as its author.

**Tooling**: `flake.nix` with bun, a stable Rust toolchain with the wasm target, `wasm-bindgen-cli` and binaryen. Docker gets a Rust build stage in front of the bun one. Reuse from Commonplace: `Dockerfile`, `vite.config.ts`, `layout.css` tokens, `components/ui`, `choice.svelte.ts`, `shortcuts.ts`, `fromProxy()` in `hooks.server.ts`, `backup()` in `db.ts`, `/typst-fonts/[file]`.

### The Rust core (`core/`)

Today it targets Typst 0.13.1 on nightly Rust; current is **0.15.1** (needs Rust 1.92). Keep its `World`/`IdeWorld` structure, port it to 0.15.1 and stable Rust. What reading the code showed must change:

- **Files are strings.** Package files go through lossy UTF-8, which breaks images and WASM plugins, and pictures can't be added at all. Store bytes; make a `Source` only for text.
- **The package namespace is ignored** (always `preview`). Resolve by namespace, and get everything from our own server.
- **Every compile returns the SVG of all pages.** Return page sizes and hashes; draw a page only when it is visible and its hash changed.
- **Positions are Monaco lines and columns**, counted in characters. Use UTF-16 offsets, which CodeMirror and Yjs both use.
- **Completion drops the start position** Typst returns. Pass it on.
- **Fonts are baked into the WASM.** Load them separately so they are cached on their own.
- **Missing**: PDF export, cache eviction between compiles (long sessions), semantic highlighting, jumps between text and preview. `typst-ide` 0.15.1 has `jump_from_click` and `jump_from_cursor`.
- Remove the `console_log!` calls that print the whole text on every edit.

Interface (all called in a worker):
`setFile · edit(path, from, to, text) · removeFile · setMain · addFont · compile() → {pages, diagnostics} · pageSvg(i) · pdf() · complete · hover · definition · highlight · jumpFromClick · jumpFromCursor`

### Documents and storage

One `Y.Doc` per document: a `files` map from file id to `{ path, text: Y.Text }` or `{ path, blob: hash }`. Renames and new files therefore sync like text does. Yjs is used from round 1, so co-writing needs no conversion.

SQLite tables:
- `documents(id, owner, title, main, created, edited)`: `owner` is a user or `team:<id>`
- `updates(doc, seq, user, at, data)`: append-only and **kept** (history needs it), unless `HISTORY_DAYS` says how long; then older ones are merged up to the next named version or release. Loading uses the latest snapshot plus the updates after it
- `snapshots(doc, seq, at, data)`: made when a document has been idle; a cache, never a reason to delete updates
- `members(doc, user, role)`: role is `write` or `read`
- `teams(id, name, created)`, `team_members(team, user, role)`: role is `admin`, `write` or `read`
- `packages(name, doc, reach)`: a name belongs to a document from its first release; `package_teams(name, team)`: the chosen teams
- `uses(doc, name, version)`: releases a document has used, and keeps
- `releases(name, version, by, at, blob, doc, seq, data, digest)`, unique by name and version; outlives its document
- `manifests(doc, name, version, data)`: what `typst.toml` says, written with every change
- `users(name, display, seen)`: filled from Authelia's headers, no credentials
- `fts`: the plain text, for the search

Pictures, fonts and PDFs are blobs by content hash in `DATA_DIR/blobs`. The nightly backup covers the database; blobs are only deleted when neither the database nor a kept backup refers to them, so a backup can always be restored. It lies in the same data folder: a copy to another machine is up to the server's own backup.

**Nothing gets lost**: every edit is kept in the browser (`y-indexeddb`) until the server has it. After a disconnect the two sides exchange state vectors. The header shows "Saved", "Saving" or "Offline".

**Unsent edits after losing access** (removed, or lowered to `read`): the server refuses them, the editor turns read-only and offers them as a ZIP download or as a new document of one's own. They are never dropped silently.

**Local copies** are kept per user (`<user>:<doc>`), so a second person on the same browser neither sees nor sends them. Signing out deletes copies that are fully sent, and asks if one isn't. A removed co-writer's copy is deleted once nothing in it is unsent; what they have already read can't be taken back.

**Deleting** a document moves it to a trash for 30 days, for its owner only. Deleted files are recovered from the history.

**Transport**: updates go up by POST and come down by server-sent events, like Commonplace's `api/mail/events` (no WebSocket support found in the Bun adapter). Cursors use the same channel, throttled, and are never stored.

### Access

- **Authelia is the only way in.** Nginx Proxy Manager asks it before every request (forward auth), as for Commonplace. To add a co-writer, create an Authelia account and allow it on the Wolframe subdomain **only**; Commonplace's rule must name Markus, not every account.
- Identity is Authelia's `Remote-User` (`Remote-Name` for display), accepted only together with `X-Proxy-Secret`. Development uses a `DEV_USER`, ignored in production.
- When the Authelia session ends, edits stay in the browser and the header asks to sign in again. "Sign out" leads to Authelia's logout.
- In production the server **refuses to start without `PROXY_SECRET`**.
- One function, `access(user, doc) → 'owner' | 'write' | 'read' | null`, is called by every document route: files, updates, events, blobs, packages. `null` answers 404, so nobody learns what exists.
- An open event stream is closed as soon as its user is removed from the document. Wolframe isn't told when an Authelia account is disabled, so a stream also ends after 5 minutes and reconnects, which passes Authelia again.
- One exception to all this: `GET /api/list`, `GET /api/search` and `GET /api/picture` (for Commonplace) check only their own token, and only read.
- **Before the first co-writer gets an account**: restrict the Authelia rules of Commonplace, and of every other service behind the same Authelia, to Markus. Commonplace's README describes a rule without a user, which lets every account in.
- **Admin** (`ADMIN_GROUP`, a group in Authelia; unset = nobody): a page listing every document's title, owner and last edit, each with "Download archive" (ZIP of the current files, without history). It is a route of its own that checks for the admin; `access()` doesn't know the admin, so no other route opens up. If an owner leaves, the ZIP is imported as a new document. Each download is written to the server's log.
- **Teams** (round 4): a team owns documents, folders and a namespace. Its admins count as `owner` of its documents. Whoever has two roles gets the higher one. A team always has an admin.
- Only the owner shares, deletes and releases. Sharing means typing an Authelia name; names seen before are suggested.
- Links in the preview open only for `http(s)` and `mailto`; a CSP covers the rest, since co-writers' content is drawn as SVG.

### Packages

- `@preview/…`: the server downloads a package once from Typst Universe, keeps it in `DATA_DIR/packages` and serves it. Its index feeds the completion.
- `@markus/name:1.0.0`: a document with a `typst.toml` is a package. The name is taken from there, the namespace from its owner's user name (Typst allows no second `/`, so not `@wolframe/markus/name`). A user gets a namespace once and keeps it; what Typst can't read becomes a hyphen, and one that is taken gets a number. The first release reserves the name for this document among those of its owner. Once the document is deleted for good, the owner can go on with the name from another one.
- **Working copy**: a version that isn't released yet resolves to the live files, for people who can open the package document. For anyone else the error is "not found or not released", the same as for a name that doesn't exist. The sharing dialog warns when a document imports such a package.
- **Release**: stores a frozen copy. **Where it may be used** (round 4) is chosen for the package: documents of its owner (always), of chosen teams, of all the owner's teams, of a team's members, or all. The importing document counts, not the reader, and what a document has used it keeps. From then on that version always means the frozen copy, also for its owner; the editor suggests raising the version. Releases stay when their document is deleted.
- **Outside Wolframe**: a package can be downloaded as a folder for Typst's local package directory (`typst/packages/<namespace>/<name>/<version>`), so the imports also compile with the Typst CLI. The ZIP of a document brings the packages it imports in `typst-packages/`.
- **In the trash**: a working copy still resolves for those who could open the document, with a warning at the import that says until when, and "Restore" for its owner. It isn't offered for new imports.
- **Changes arrive**: a document that imports a working copy, or a package that isn't there, asks every 3 seconds while it is visible.
- **Templates**: a new document can start from the folder that `[template]` names.

### Screen

```
┌ ▦ ‹ Thesis ▾ ───────────── Saved · Ana ● ─── Share  PDF  ⋯ ┐
├──────────┬──────────────────────────┬──────────────────────┤
│ main.typ │ = Introduction           │                      │
│ ch1.typ  │ We show that $x^2$ |Ana  │        page 3        │
│ refs.bib │ @knuth1984               │                      │
│ img/     │                          │                      │
├──────────┴──────────────────────────┴──────────────────────┤
│ 1 error · ch1.typ:14 unknown variable: foo                 │
└────────────────────────────────────────────────────────────┘
```

Commonplace's look: monochrome, Inter, `⋯` menus, same dialogs. The top left goes back to the document list, with a link to Commonplace if `COMMONPLACE_URL` is set. While there are errors, the preview keeps the last good pages. Ctrl+click jumps to a definition; a click in the preview jumps to the text.

## Rounds

Each round ends usable, and gets its own detailed plan when it starts.

**0. Core and speed test (throwaway page).**
Port the core, then measure in the browser with a generated 60-page document (chapters, math, figures, bibliography) and a Touying deck.
- Goal: under 200 ms from keystroke to the visible page updated, typing never blocked, memory level after 1,000 edits.
- If it misses the goal, we stop and decide together before building on it.

**1. Solo editor.**
Document list, file list (new, rename, move, upload, drop), editor, preview, errors, completion, hover, jumps, PDF export, ZIP import/export, Universe packages, search, backup, Docker and Authelia setup.
- Start: blank, or a copy of an existing document as a template. An assignment template needs no more than that.

**2. Commonplace connection.**
- Wolframe: `GET /api/list?user=` with its own bearer token, read-only, returning id, title, address and last edit. Commonplace calls it over the Docker network, past Authelia.
- Wolframe: `GET /api/search?user=&q=`, same token: hits in title and text among the documents that user can open, as id, title, path and a snippet in plain text, which Commonplace escapes.
- Commonplace's search asks it live through the module's server `search` hook, so no text is copied. That hook (`ServerModule.search`) is synchronous today and has to allow a promise. If Wolframe doesn't answer within about 300 ms, titles from `typst_docs` are still found.
- Commonplace: module `typst` in `src/modules/registry.ts`, with
  - page `src/routes/(app)/typst`: documents by project, opened in Wolframe
  - `nav`, `search`, `projectSections`, and `init` for a sync every 5 minutes and on opening the page
- New collection `typst_docs` (`{ title, url, edited, projectId }`) in `COLLS` and `indexers` of `src/lib/server/db.ts`, `types.ts`, `data.svelte.ts`. The palette's opening needs a case in `hrefFor()` (`src/lib/ui.svelte.ts`).
- The sync writes only title, url and edited, so the project chosen here stays. A failed request must throw, never count as an empty list (the same trap as in `dav.ts`).
- Env `WOLFRAME_URL`, `WOLFRAME_INTERNAL_URL`, `WOLFRAME_TOKEN`, `WOLFRAME_USER`; entries in `MIGRATIONS.md`, `README.md`, `CLAUDE.md`.

**3. Own packages.** `typst.toml`, own namespaces, releases, download, completion for them.

**4. Writing together.** Sharing, teams, roles, live edits, names and cursors, where a package may be used.

**5. History.** "Who changed what lately" from the update log, going back to an earlier state, the admin's archive page.

## First steps after approval

1. Clone the Wolframe repo to `../wolframe` if it isn't there, and create the local branch `next`. Nothing is pushed unless Markus asks.
2. Save this design there as `docs/superpowers/specs/2026-12-23-wolframe-design.md`, and have it checked by a reviewer agent for gaps (say so if you'd rather skip that).
3. Write the detailed plan for round 0, also in `../wolframe`.
4. Build round 0 and report the measurements.

Commonplace itself isn't touched before round 2. The uncommitted iPad changes there stay as they are.

## Risks

- **Preview speed on long documents**: measured in round 0 and good in Firefox and Chrome, **if only the changed parts of a page are replaced**. Replacing whole pages froze Firefox for about half a second every 100 to 200 edits.
- **Typst upgrades** change Rust interfaces each release. Keeping all Typst code behind the interface above limits this to `core/`.
- **Size of the WASM download**: measured in round 0, compressed and cached.
- **Two people offline in the same paragraph** merge without conflicts, but the sentence may need a human look. That is how Yjs works.

## Verification

- **Core**: `cargo test`, ported from the existing tests, plus binary files, emoji positions, resolution of `@preview` and own packages, PDF starts with `%PDF`.
- **Server** (`bun test`): every route against every role, including "no role → 404"; start refused without `PROXY_SECRET`; `Remote-User` without the secret gets 401; an unreleased package is refused to people without access; snapshot plus later updates gives the same text as all updates; list and search routes refuse a wrong token and never show documents of others; the admin gets the archive and 404 everywhere else, others get 404 for it.
- **Sync**: two `Y.Doc`s with random edits and dropped connections end up equal, also after a server restart.
- **In the browser** (headless Firefox and Chromium + playwright-core, scratch `DATA_DIR`): type → preview changes; error → jump; upload a picture; import a package; export PDF; two sessions with different `Remote-User` write together; removing one cuts them off at once.
- **Commonplace**: `bun run check && bun test && bun run build` (with a scratch `DATA_DIR`), and all pages still work with Wolframe stopped.
