# Round 2: Commonplace Connection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Markus finds and opens his Wolframe documents from Commonplace, by title, by the text inside them, and under the project they belong to.

**Architecture:** Wolframe gets two read-only routes behind a token of their own. Commonplace gets a module `typst`: its server copies the list of documents (never their text) into a collection every 5 minutes, and asks Wolframe live while searching. The browser only talks to Commonplace; a document opens in Wolframe in a new tab.

**Tech Stack:** as in both repos; no new dependency.

**Spec:** `docs/superpowers/specs/2026-12-23-wolframe-design.md`, "Round 2" and "Access"

## Global Constraints

- Two repos. Wolframe: branch `next`, in place. Commonplace: new branch `typst` in a worktree of its own, `/Users/markushamacher/Documents/Programmierung/Personal/commonplace-typst`, from its `main` (`0cefa3e`). The folder `../commonplace` with the uncommitted iPad work isn't touched, and nothing is merged into its `main`.
- Local commits, nothing pushed.
- **New or changed screens need Markus's OK on the design artifact first** (Task 2, before Tasks 5 and 6).
- Everything through `nix develop -c`, bun only, a scratch `DATA_DIR` for tests, servers and builds. Browser checks in Firefox, then Chromium.
- The token routes only read, check only their token, and show only what the named user can open.
- The sync writes only `title`, `url`, `edited` and `gone`; `projectId` belongs to Commonplace.
- A failed request throws. It never counts as an empty list.
- Commonplace works fully with Wolframe stopped, and its search waits at most 300 ms for it.
- Commonplace's look and rules (its `CLAUDE.md`): monochrome, `⋯` menus, no native pickers, `modules never import each other`.

## Decisions beyond the spec

- **Wolframe's variable is `API_TOKEN`**; unset, both routes answer 404. Commonplace's `WOLFRAME_TOKEN` holds the same value.
- **An unknown user gets 404, not an empty list.** With a typo in `WOLFRAME_USER` every document, and with it every project chosen here, would otherwise disappear. A name is known after its first visit to Wolframe.
- **A document missing from the list is hidden (`gone`), and removed after 35 days.** Wolframe's trash keeps documents for 30: one restored from there still has its project.
- **Snippets travel as plain text** with `\u0001` and `\u0002` around the hits, not as escaped HTML as the spec has it. Commonplace escapes them itself, and accepts only paths like `/d/<id>`. Co-writers will reach Wolframe, so a fault there must not run scripts in the app that holds the mail.
- **The routes return a path, not an address**: Wolframe doesn't know its public name. Commonplace puts `WOLFRAME_URL` in front.
- **Switched on without the variables**, the page says what to set, like Mail without accounts.

## Review Focus

1. Wolframe answers with a sign-in page (200, HTML), a redirect, or half a list: nothing here changes (Task 3).
2. Wolframe accepts the connection and never answers: the search shows Commonplace's own results after 300 ms at the latest (Task 4).
3. A title or text with `<img onerror=…>`, or a path like `javascript:…`: shown as text, or refused (Tasks 3 and 4).
4. A document goes to the trash and comes back: its project is still set (Task 3).
5. The project is changed while a sync runs: the choice stays (Task 3).

## Files

| File | Responsibility |
|---|---|
| Wolframe `src/lib/server/token.ts` | is this one of the token routes, and is the token right |
| Wolframe `src/routes/api/{list,search}/+server.ts` | the two routes |
| Commonplace `src/modules/typst/server/wolframe.ts` | asking Wolframe, checking its answers, sync, search |
| Commonplace `src/modules/typst/module.server.ts` | timer, search hook |
| Commonplace `src/routes/api/typst/+server.ts` | state of the sync (GET), sync now (POST) |
| Commonplace `src/modules/typst/{module.ts,typst.svelte.ts}` | nav, search, project section; sync from the browser |
| Commonplace `src/modules/typst/{DocRow,ProjectDocs}.svelte`, `src/routes/(app)/typst/+page.svelte` | the screens |

---

### Task 1: Wolframe's token routes

**Files:** Create `src/lib/server/token.ts`, `src/routes/api/list/+server.ts`, `src/routes/api/search/+server.ts`, `tests/token.test.ts`. Modify `src/hooks.server.ts` (`handle`), `src/lib/server/docs.ts` (`find`), `docker-compose.yml`, `README.md`, `MIGRATIONS.md`, `CLAUDE.md`.

**Interfaces, produced:**
- `GET /api/list?user=` → `{ id: string; title: string; path: string; edited: string }[]`, last edited first, without the trash; `path` is `/d/<id>`
- `GET /api/search?user=&q=` → the same fields plus `snippet: string` (plain, hits between `\u0001` and `\u0002`), at most 20
- `tokenRoute(event): Response | null | undefined`: `undefined` = another route, `null` = let it through, else the refusal
- `docs.ts`: `hits(user, q)` returns raw snippets; `find()` is `hits()` with the escaping it has today

- [ ] **Tests** in `tests/token.test.ts`, against the built server (`start({ API_TOKEN: 'x'.repeat(32) })`):
  - without a token, with a wrong one, and signed in as a user but without a token → 401
  - server started without `API_TOKEN` → 404 with any token, also with `Bearer ` and nothing after it
  - `POST` to both → 405; the token on `/api/doc` and `/d/x` → 401
  - no `user` → 400; a user never seen → 404; a known user without documents → `[]`
  - the list holds own documents and those shared with `read` or `write` (row in `members`), not a stranger's, not one in the trash
  - search finds a word in the text and one in the title; a stranger's document never; `<b>` in the text comes back as `<b>`
  - the documents page's search still escapes (existing test in `routes.test.ts` stays green)
- [ ] Run `nix develop -c bun test tests/token.test.ts`: fails with 401 where 200 is expected. Implement: `handle` asks `tokenRoute` before `userOf`; the comparison is `timingSafeEqual`, as in `fromProxy`. Run again: passes.
- [ ] README: `API_TOKEN` in the table, that Commonplace reaches `http://wolframe:3000` over the Docker network past Authelia, and that the token reads everybody's titles and text. `API_TOKEN: ${API_TOKEN:-}` in the compose file.
- [ ] Whole suite, `check`, `lint`. Commit.

### Task 2: Design

**Deliverable:** artifact "Commonplace: Typst documents", private to Markus, drawn with the tokens and the header of "Commonplace web app" (`901da163-…`, read only). No code of Tasks 5 and 6 before his OK; Tasks 3 and 4 go on meanwhile.

| Board | Shows |
|---|---|
| Page, variant A | rows by project: title, last edit, "Open Wolframe" in the bar; light and dark |
| Page, variant B | tiles with the first page, as in Wolframe. Needs a third token route for the pictures, and Commonplace's server has to pass them on |
| Choosing the project | the row's `⋯` menu |
| States | no documents yet · Wolframe doesn't answer (the last known list stays, with its time) · variables not set |
| Project page | section "Typst documents" |
| Palette | documents among the results, with their tab and icon; a hit inside the text |
| Switcher | the new tile |

Proposed there: name "Typst", shortcut `g y`.

- [ ] Draw, look at it in both themes, fix, give Markus the link
- [ ] After his OK: note link, version and decisions in `docs/design-round-2.md`, commit. If he picks B, write its route and its tests into this plan before Task 5

### Task 2b: The first pages (variant B, chosen by Markus on 2026-12-24)

**Files:** Wolframe: create `src/routes/api/picture/+server.ts`, modify `src/lib/server/token.ts`, `tests/token.test.ts`. Commonplace: create `src/routes/api/typst/picture/[id]/+server.ts`, modify `wolframe.ts`, `TypstDoc`, `tests/typst.test.ts`.

**Interfaces, produced:**
- Wolframe: list entries get `picture: string | null` (when it was made); `GET /api/picture?user=&id=` → the image, 404 without one, without access, or in the trash; same token
- Commonplace: `TypstDoc.picture?: string | null`; `picture(id: string, limit = 5000): Promise<Response>`; `GET /api/typst/picture/<id>?at=<picture>`, kept by the browser for good under that address

- [ ] **Tests**, Wolframe: own and shared documents' pictures; a stranger's, one in the trash, an unknown id, none made → 404; without the token 401
- [ ] **Tests**, Commonplace: PNG and WebP pass with their type and `nosniff`; SVG, HTML, more than 1 MB, a redirect, no answer → 404 or 502, never the content; an id not in the list, or `gone` → 404 without asking; the sync takes a new `picture` over and refuses one that isn't a date
- [ ] Fail, implement, pass, commit in both

### Task 3: Commonplace: the collection and its sync

**Files:** Create the worktree; `src/modules/typst/server/wolframe.ts`, `src/modules/typst/module.server.ts`, `src/routes/api/typst/+server.ts`, `tests/typst.test.ts`. Modify `src/modules/registry.ts` (id `typst`, `href: '/typst'`, `routes: ['(app)/typst', 'api/typst']`), `src/lib/server/db.ts` (`COLLS`, `indexers`), `src/lib/types.ts`, `src/lib/data.svelte.ts` (`CollName`, `db`).

**Interfaces, produced:**
- `interface TypstDoc extends Base { title: string; url: string; edited: string; projectId?: string | null; gone?: string }`, collection `typst_docs`, id = Wolframe's id; indexed by title, not while `gone`
- `config(): { url: string; internal: string; token: string; user: string } | null` from `WOLFRAME_URL`, `WOLFRAME_INTERNAL_URL` (default: `WOLFRAME_URL`), `WOLFRAME_TOKEN`, `WOLFRAME_USER`; `null` if one is missing
- `sync(): Promise<State>`, `state(): State`, `State = { configured: boolean; lastSync: string | null; error: string | null; changed: boolean }`. Never rejects: what failed is in `error`. Two calls at once share one request
- `GET /api/typst` → `State`; `POST /api/typst` → `State` after a sync

- [ ] **Tests** in `tests/typst.test.ts`, with a `Bun.serve` in Wolframe's place:
  - a new document is added with `url` = `WOLFRAME_URL` + path; a changed title is taken over; an unchanged one isn't written (`updatedAt` stays); the request carries the token and the user
  - `projectId` set here survives a changed title, and one set while the answer is still on its way
  - missing in the list → `gone` is set, `projectId` stays, the title isn't found any more; back in the list → `gone` is away; `gone` for 36 days → removed
  - each of these leaves the collection as it was and sets `error`: 401, 404, 500, a redirect, 200 with HTML, `{}` instead of a list, one entry without `title`, one with path `javascript:alert(1)` or `//evil.example/d/x`, no answer within 10 s (limit passed in as a parameter)
  - an empty list from a 200 is a real empty list: everything becomes `gone`
  - no variables, or the module switched off: no request is made
- [ ] Fail, implement (`fetch` with `redirect: 'manual'` and `AbortSignal.timeout`; check the whole list before the first write; write in one transaction with `patch`, reading each doc again), pass
- [ ] `init`: sync at once and every 5 minutes. `bun run check && bun test && bun run build`, once more with `MODULES=calendar,tasks`. Commit.

### Task 4: Commonplace: the search asks Wolframe

**Files:** Modify `src/lib/server/modules.ts`, `src/routes/api/search/+server.ts`, `src/modules/typst/module.server.ts`, `src/modules/typst/server/wolframe.ts`, `src/lib/server/db.ts` (export `marked(s: string): string`, the escaping `search()` does today). Test: `tests/typst.test.ts`.

**Interfaces, produced:**
- `ServerModule.search?: (q: string) => SearchHit[] | Promise<SearchHit[]>`
- `searchTypst(q: string, limit = 300): Promise<SearchHit[]>` with `coll: 'typst_docs'`, `project` from the collection. Documents the collection doesn't have yet, or that are `gone`, are left out

- [ ] **Tests**:
  - a word only in the text is found, with `<mark>` around it; `<img src=x onerror=…>` in the snippet arrives escaped
  - a server that never answers: `[]` after 300 ms (below 400 ms measured); a stopped one and an answer with HTML: `[]`
  - the route: one module's hook throws or rejects → the others' hits and the local ones are still there, and hooks run at the same time
  - with Wolframe stopped a title is found through the local index
- [ ] Fail, implement, pass. Whole suite. Commit.

### Task 5: Commonplace: the page and the project

**Only after the OK of Task 2.** **Files:** Create `src/modules/typst/{module.ts,typst.svelte.ts,DocRow.svelte,ProjectDocs.svelte}`, `src/routes/(app)/typst/+page.svelte`. Modify `src/routes/(app)/projects/[id]/+page.svelte` (`del`).

**Interfaces, produced:** `typst: State & { busy: boolean }` (reactive), `syncTypst(): Promise<void>` (reloads `db.typst_docs` if `changed`)

- [ ] `syncTypst` runs in the module's `start`, on opening the page, and when the window gets the focus (at most once a minute): coming back from Wolframe shows a new document
- [ ] The page as approved: documents by project, "No project" last, following the focused project (`inFocus`), without `gone`. Links open in a new tab with `rel="noopener"`. The project is set with `update('typst_docs', id, { projectId })`, so Undo works
- [ ] Deleting a project frees its documents too (`typst_docs` in the list in `del()`)
- [ ] **Browser check** (playwright-core, script in the scratchpad, both browsers) with a real Wolframe and its token: the document is listed → choose a project → it's on the project's page → reload, still there → Undo; rename it in Wolframe, focus the window → new title; stop Wolframe → the list stays and the page says so. Screenshots beside the approved boards, light and dark
- [ ] Commit.

### Task 6: Commonplace: the palette

**Only after the OK of Task 2.** **Files:** Modify `src/lib/palette.ts` (`ItemType`, `TYPES`), `src/lib/paletteItems.ts` (`TYPE`, `itemOf`, `localItems`), `src/lib/components/app/CommandPalette.svelte` (`ICON`, `choose`), `src/lib/ui.svelte.ts` (`hrefFor`). Test: `tests/palette.test.ts`.

- [ ] **Tests**: `tabsFor` lists the new kind; `rank` finds a document by title, and by a server hit alone
- [ ] `hrefFor('typst_docs', id)` returns the document's `url`, or `/typst` if it isn't loaded. `goto()` refuses other sites, so `choose()` opens such an address with `window.open(url, '_blank', 'noopener')`. Opened documents show under "Go back to"
- [ ] Browser check, both browsers: Ctrl K, a word from inside a document → hit with snippet → Enter opens it in a new tab; "Pin a note, task, event…" pins a document; Wolframe stopped → found by title
- [ ] Commit.

### Task 7: Documentation and the whole

- [ ] Commonplace: `README.md` (setup, the four variables, the module in the list), `docker-compose.yml` (commented variables, module names), `MIGRATIONS.md` ("No action needed"; new collection), `CLAUDE.md` (the module; the sync's rules)
- [ ] Both suites, `check`, `lint`, builds, Wolframe's browser tests. Every Commonplace page opens with Wolframe stopped, without errors in the console
- [ ] One fresh reviewer for both branches with the Review Focus above, one pass of fixes, report to Markus. Not testable here: the two containers on one Docker network
