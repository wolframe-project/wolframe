# Round 5: history, going back, and the admin's archive

## Context

Rounds 1–4 run at wolframe.cc-web.cloud; several people can now write in one document. What is missing is seeing who changed what, getting something back that was deleted or overwritten, and a way to rescue the documents of somebody who has left. Two loose ends of round 4 come along: a wrong message, and a missing warning.

Every edit has been stored with its writer and time since round 1 (`updates`), and pictures stay as long as their document. So the history also covers everything written before this round, and nothing about the storage of text changes. Replaying 40,000 stored edits took 0.1 s in a measurement.

Spec: `docs/superpowers/specs/2026-12-23-wolframe-design.md` ("Access": Admin; round 5).

**Decided by Markus**
- Whoever can **write** in a document sees its history. Readers see only the current version.
- An earlier version shows the source with its changes marked, and its pages beside it. The whole version or a single file can be brought back.
- Versions can be named ("Handed in"). Package releases appear in the list by themselves.
- The archive page is for members of an **admin group**.

## How it works

**The list of versions** is worked out from `updates`, not stored. Edits belong to one version until 10 minutes pass without any, or it has lasted an hour. A named version, a release or a going back also ends one. Each entry has its time, the people who wrote, and the files that changed.

**An earlier version** is the log replayed up to that edit. The browser gets it as a `Y.Doc` of its own and shows it with the existing compiler, preview and file tree, read-only. Marks compare it with the version before.

**Going back is a new edit**, made in the browser on the open document and sent like typing. Nothing in the history is removed, it can be undone, it also works for others who are writing at that moment, and deleted files return under their old id (so the main file is found again). Text is changed only where it differs, so other people's cursors stay.

**What an earlier version can't show:** title and main file as they were (not in the log), and packages that weren't released (they are shown as they are now). Edits made offline appear at the time they arrived.

**Admin:** Authelia's proxy already sends `Remote-Groups` and always sets it itself. Env `ADMIN_GROUP` (unset = nobody) names the group. On the server it will be `admins`, which holds `markus` and `admin`. The page lists every document with title, owner, last edit and whether it is in the trash, each with "Download archive": the current files and the own packages they import, without history. `access()` doesn't know the admin, so no other route opens up. Every download is written to the server's log.

## Rules for this round

- Screens go into a design artifact first and wait for Markus's OK. Tasks 1–3 have no screens and are built meanwhile.
- `updates` stays append-only. `access()`/`need()` decide about documents; the admin routes are the one named exception and only read. No access, not an admin and not there give the same 404.
- Tests first; Firefox, then Chromium; scratch `DATA_DIR`; `MIGRATIONS.md`. Commits on `next`; nothing pushed or deployed without being asked.

## Tasks

**0. Plan and design.** Save this plan as `docs/superpowers/plans/2026-12-25-round-5-history.md`. Artifact "Wolframe: history", light and dark:
- history of a document: versions by day with people, files, names, releases; an earlier version with marks and pages; deleted, new and renamed files, pictures; a narrow window; a document without earlier versions
- naming, renaming, removing a name; showing only named ones
- bringing back everything or one file, and what is said afterwards (with "Undo")
- where "History" is in the ⋯ menu
- admin page, with its entry in the menu, search, trash mark
- loose ends: "You can only read now" with unsent changes, different from "no longer have access"; moving a document out of a team says who can't open it any more
- "Can write" in the sharing dialog mentions that it includes the history

**1. Readers don't get old edits** (`server/events.ts`). Today a reader can ask the stream for everything (`events?after=0`), including deleted text. For readers it sends only edits of the last minute, otherwise `resync`. Check in `sync.ts` that a reader's `resync` ends in one new `state` request, not a loop.

**2. History on the server** (new `server/history.ts`, `db.ts`, `docs.ts`)
- Table `marks (doc, seq, kind: name|back, text, by, at)`; `purge()` clears it.
- `versions(doc)`: one pass over the log, one Yjs transaction per version; `observeDeep` tells the changed files.
- `stateAt(doc, seq)`: the document at that edit.
- Routes, all `need(…, 'write')`: `GET api/doc/[id]/history`, `GET api/doc/[id]/history/[seq]`, `PUT` and `DELETE api/doc/[id]/history/[seq]/name`, `POST api/doc/[id]/history/back` (notes which version was brought back).
- Releases come from `releases.doc` and `releases.seq`.

**3. Going back, and the archive**
- New `src/lib/history.ts`: `bringBack(doc, old, ids?)` on the open `Y.Doc`, returns the undo, like `removeFiles()` in `project.ts`.
- `access.ts`: `userOf()` also says whether the user is an admin; only together with `PROXY_SECRET`.
- Routes `GET api/admin/doc` and `GET api/admin/doc/[id]/zip`. The ZIP code of `api/doc/[id]/zip` is shared; packages are found as the document's owner would (for a team: as one of its admins).

**4. Screens after the OK**
- Page `/d/[id]/history`; `Preview`, `FileList` and `FileView` take what they need from a small read-only stand-in for `Workspace` instead of being copied.
- Marks with `unifiedMergeView` of `@codemirror/merge` (new devDependency), without its buttons, in the editor's theme.
- Page `/admin`; entries in `TopBar` and `AccountMenu`.
- `sync.ts` tells "can only read now" (403) from "no access" (404); texts in `TopBar` and `d/[id]/+page.svelte`. `MoveTo.svelte` gets the note about who loses access.

**5. Finish**
- README (history, admin page, `ADMIN_GROUP`, that the proxy must set `Remote-Groups`; for Authelia also that OpenID sign-ins need a policy of their own), MIGRATIONS, CLAUDE.md, spec, `docs/design-round-5.md`.
- All suites in both browsers; one fresh reviewer agent for the whole branch, as in the rounds before; one fix pass.
- Then ask before pushing and deploying. Deploying copies the database first, tries the build on a copy of the data, and adds `ADMIN_GROUP: admins` to `~/claude-workspace/oraclevcn/wolframe/compose.yaml`.

## Review focus

1. A reader, a former writer or a stranger gets at old text: by the stream, a version's number, a picture's hash, or the names of versions.
2. Going back while somebody else types in the same file, while offline, or right before losing access: nothing of theirs is lost.
3. Somebody forges `Remote-Groups`, or `ADMIN_GROUP` is unset or empty: nobody is admin.
4. Very long histories, one with a single huge edit, and one with edits that arrived late from another device.
5. A version whose main file, picture, font or package no longer exists.

## Verification

- `bun test`: each new route against owner, writer, reader, team roles, former member, stranger and admin; grouping of versions at the 10-minute and one-hour limits; replay at every edit equals the document at that time; `bringBack` with random edits from two people; readers' stream; upgrade of a database from round 4.
- Browser, both: write, delete a paragraph and a file, open the history, see the marks and pages, bring back one file, undo, bring back everything while a second person types; name a version; reader sees no "History"; admin page lists and downloads, others get "not found"; both loose ends.
- Opening the history of a document with 40,000 edits in under a second; typing speed as before (`bench/editor.ts`, 72–76 ms).

## Not in this round

Colours per writer inside the marks, comments, comparing any two versions, deleting parts of the history, history in the ZIP, an admin changing or opening documents, real e-mail for Authelia.
