# Round 3: own packages

## Context

Rounds 1 and 2 run at wolframe.cc-web.cloud. Shared functions and layouts still have to be copied from document to document. After this round a document can be a package: `#import "@wolframe/name:1.0.0"` works in every other document, released versions never change, and a package can bring a template that "New" starts from.

Spec: `docs/superpowers/specs/2026-12-23-wolframe-design.md`, "Packages".

**Decided by Markus:** a menu entry "New package" · also in this round: templates, own packages in a document's ZIP, Ctrl+click into the package · built in this session, one fresh reviewer agent at the end, then deployed.

**Already there:** tables `packages` and `releases` (empty), blobs of releases safe from `cleanBlobs()`, the core asks `/packages/<namespace>/<name>-<version>.tar.gz` for every namespace (`core/src/packages.rs`), the route `src/routes/packages/[ns]/[file]`. `Bun.Archive` (tar.gz) and `Bun.TOML` were tried: no new dependency.

## Rules for this round

- Screens go into a design artifact first and wait for Markus's OK. Tasks 1–4 have no screens and are built meanwhile.
- `access()` decides who may see a working copy. "Not released", "not yours" and "doesn't exist" give the same 404.
- A release is never changed or deleted, and outlives its document. Only the owner releases.
- Only the server reads `typst.toml` as TOML; the browser asks it.
- Tests first; Firefox, then Chromium; scratch `DATA_DIR`; `MIGRATIONS.md`. Commits on `next`, nothing pushed without being asked.

## Tasks

**0. Plan and design.** Save this plan as `docs/superpowers/plans/2026-12-24-round-3-packages.md`. Artifact "Wolframe: packages", light and dark, with these boards:
- "New" menu with "Package…" and "From a template…"; name dialog; template picker (first-page picture, description)
- top bar of a package document with "Release…"; release dialog: name, version, notes on what is wrong, earlier releases with download and the import line to copy
- "1.0.0 is released, your changes since then aren't": raise to 1.0.1 / 1.1.0 / 2.0.0
- states: broken `typst.toml`, name taken, the document has errors, not everything sent yet
- package mark on document tiles; completion list with own packages first; message when Ctrl+click can't open the package

**1. The manifest and working copies** (`server/packages.ts`, `docs.ts`, `db.ts`, package route)
- `manifest(files)` → name, version, entrypoint, description, template, or what is wrong. Name `[a-z][a-z0-9_-]*`, version `x.y.z`, the entrypoint has to exist.
- Table `manifests (doc, name, version, data)`, written with the search text in `index()` and brought up to date before every lookup. Existing documents are indexed once.
- `GET /packages/wolframe/<name>-<version>.tar.gz`: a release → frozen copy, cached for good. Otherwise the working copy, if `access()` allows: `no-store`, an ETag from the document's last update, and a header that marks it.
- Two documents with one name (a copy): the one that holds the name counts, before the first release the older one.

**2. Releasing**
- `POST /api/doc/[id]/release` (owner). Refused: broken manifest, a version that exists, a name held by another document, a picture that isn't uploaded yet. Name, blob and release go in together or not at all.
- If the document that held a name is gone for good, whoever made its last release may go on with it from another document.
- `releases` gets `doc`, `seq` and `data` (description, template). `putBlob()` is split, so a release's blob belongs to no document.
- `GET /api/doc/[id]/package`: manifest or its fault, releases, changed since the last one.
- `GET /api/packages/wolframe`: what this user can import: name, versions, description, template, the document if they can open it.
- `GET /packages/wolframe/<name>-<version>.zip`: as `wolframe/<name>/<version>/…`, for Typst's local package folder.

**3. Changes arrive in open documents** (`core/src/{packages,wasm,lib}.rs`, `core/worker.ts`, `core/client.svelte.ts`)
- The core forgets a single package on request; a missing `@wolframe` package says "not found or not released".
- The worker reports which working copies and missing `@wolframe` packages a document uses. While the tab is visible and there are any, the client asks every 3 seconds (`If-None-Match`, usually a 304) and compiles again when something changed. Documents without such imports ask nothing.

**4. While writing** (`editor/typst.ts`, `workspace.svelte.ts`)
- Completion for `"@…`: own packages first, then Universe. What is inside a package is completed already.
- Ctrl+click on something from an `@wolframe` package opens its document in a new tab, at the definition (looked up by its name near the place, since a release can be older than the document).

**5. Screens after the OK**: "New package" (creates `typst.toml`, `lib.typ` and `example.typ` as main file), release dialog, raising the version (an ordinary edit in `typst.toml`, so Undo works), tile mark.

**6. Templates and ZIP**
- `POST /api/doc` with `template: "name:version"`: the files below the template's `path` as a new document, its `entrypoint` as main file.
- "Download as ZIP" (`Workspace.zip()` and `api/doc/[id]/zip`) adds the `@wolframe` packages used, also indirectly, under `typst-packages/wolframe/…`, with a short text: `typst compile --package-path typst-packages main.typ`. Without own packages the ZIP stays as it is.

**7. Finish**
- README, MIGRATIONS, CLAUDE.md, spec where it differs; `docs/design-round-3.md` with the approved version.
- All suites, both browsers; one fresh reviewer agent; one fix pass.
- Deploy: a copy of the server's database (`VACUUM INTO`), then `~/claude-workspace/oraclevcn/wolframe/deploy.sh`. Afterwards: healthy, the documents still there, no errors in the log.

## Review focus

1. A package is edited while another document imports it, also with a syntax error in between, and then fixed.
2. Someone without access asks for a working copy, or tries to release under a taken name.
3. Two releases of one version at the same moment; a release while the last edits are still on their way.
4. A copied, renamed, trashed or purged package document: the releases still work, and the name stays protected.
5. Packages that import each other in a circle, or a package with a large picture or a font.

## Verification

- `bun test`: every route against owner, reader and stranger; release and restore from a backup; existing database upgraded. `cargo test`: forgetting one package, the message.
- Browser (both): new package → import in a second document → edit the package, the second one follows without reload → release → edit again, the second one keeps the release → raise the version → template → ZIP.
- The ZIP and the CLI folder compiled with the real Typst CLI from nixpkgs.
- Typing speed measured again (`bench/editor.ts`): no slower than before.

## Not in this round

Templates from Typst Universe, publishing to Universe, the `exclude` list in `typst.toml`, deleting releases, and the warning when sharing a document that uses an unreleased package (round 4, with the sharing dialog).
