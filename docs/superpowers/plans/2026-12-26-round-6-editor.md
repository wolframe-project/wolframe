# Round 6: a better editor (and the roadmap after it)

## Context

Rounds 0 to 5 are built and live. Markus now wants quality of life in the editor first, then help with long documents, then the other directions from the brainstorm (everything except Claude in the editor). He took all nine added ideas and the split into rounds, and asked to have it written down before round 6 starts. A visual table editor came up as a thought for later.

Result of round 6: documentation where the cursor is, more room for the text, and less typing by hand. No change to the database, the server's routes or the shape of a document.

## Step 0: write it down

- New `docs/superpowers/specs/2026-12-26-roadmap.md` with the table below.
- This plan goes to `docs/superpowers/plans/2026-12-26-round-6-editor.md`.
- In the first spec, "comments and suggestions" is no longer ruled out: point to the roadmap.
- Commit on `next`.

| Round | What |
|---|---|
| **6 Editor** | Hover documentation, tidy, multicursor, pasting images, smart paste, tabs, quick open, parameter hints, writing keys, preview follows the cursor |
| **7 Long documents** | Outline, sources (DOI, search by author and title), find and replace in all files, spell check (German, English), word count, rename everywhere |
| **8 Tools in the text** | Formatter (typstyle), quick fixes, colour swatches, **table editor** |
| **9 Slides** | Presenting in the browser, presenter window with notes, next slide, timer |
| **10 Handing in** | PDF/A, check for TODOs and empty references, a named version that keeps its exact PDF |
| **11 Comments** | On a place in the text |
| **12 Commonplace** | A note becomes a document, deadlines beside the document |

- Table editor, as Markus described it: tables stay normal text, and that stays the default. A right click on one opens a window that shows every cell in its place.
- Open, not decided: a backup to another machine with one real test of restoring it, and automatic tests on every push.
- My placing, easy to change: smart paste and "preview follows" are in round 6 because they share code with it. Formatter, quick fixes and swatches got a round of their own, so that 7 doesn't get too big.

## Rules for this round

- Screens go into a design artifact first and wait for Markus's OK. The parts without screens are built meanwhile.
- Tests first. Firefox, then Chromium. Scratch `DATA_DIR`. Commits on `next`; nothing is pushed or deployed without being asked.
- Typing stays as fast as it is (72–76 ms in the thesis).
- Text from documentation is never put into the page as HTML: co-writers and packages write it.

## Design artifact "Wolframe: editor", light and dark

- Hover: a Typst function, an own function with tidy comments, a parameter, a value; long text scrolls
- Parameter hints while typing, with the current parameter marked; together with the completion list
- Tabs: preview tab (italic), kept tab, main file, two files with the same name, others in a file, too many tabs, a picture, a narrow window; the button that hides the file list
- Quick open: files, headings, commands; nothing found
- Name field after pasting an image; dropping an image into the text
- "Follow the cursor" at the preview's zoom bar
- Colours inside `///` comments, and the completion for them

## Tasks

**1. Documentation in the core** (new `core/src/docs.rs`; `ide.rs`, `wasm.rs`, `core/types.ts`, `worker.ts`, `client.svelte.ts`)
- `typst_ide::tooltip` only gives the first sentence, and its search for comments is private. Our own version finds the value with the public `typst_ide::analyze_expr` (else in the library's scope) and collects the `///` lines above a `#let` or a parameter.
- Typst's own documentation and tidy's are both Typst markup: parse with `typst::syntax::parse` into a small tree (paragraph, heading, list, code, bold, link). The browser builds elements from it with `textContent`.
- `Hover` becomes: signature, return type, parameters (type, default, required, text), body, link to typst.app where the category is known. Values, labels, lengths and fonts still use `typst_ide::tooltip`.
- tidy 0.4: `-> int | float` at the end of a block, parameters documented above their name, `@name` and `@name.param`, ```` ```example ````/```` ```examplec ```` with `>>>` and `<<<` lines. Examples are shown as code, not drawn. The old syntax (`- x (int): …`) is read, not offered. Read tidy's manual first: only its README and migration notes have been checked.

**2. Parameter hints** (`ide.rs`; new `src/lib/editor/hints.ts`)
- New question `signature(path, pos)`: the call around the cursor and which parameter it is in. Also for `#set` and in formulas.
- Shown by typing `(` or `,`, and with Cmd/Ctrl+Shift+Space. Escape closes it. The function is only looked up again when another call is entered.

**3. Tidy while writing** (`ide.rs`, `editor/typst.ts`)
- Colours inside `///`: types, references, code, `->`. Only for what is visible, as now.
- Completion: types after `->` and `|`, functions and parameters after `@`, and "Document this function" after `///`, which writes the skeleton with all parameters.
- Enter in a `///` block goes on with `/// `.

**4. Multicursor** (`editor/index.ts`)
- `allowMultipleSelections`, Alt+click for one more cursor, Alt+drag for a column. Cmd/Ctrl+D and Cmd/Ctrl+Alt+↑/↓ are bound already and then work.
- Cmd/Ctrl+click stays "go to the definition".

**5. Pasting and dropping** (new `src/lib/upload.ts`, `src/lib/editor/paste.ts`; `FileList.svelte`, `FileView.svelte`)
- `upload()` moves out of `FileList`, and the relative `#image("…")` path out of `FileView`; both are reused.
- An image goes into `images/` or `img/` if there is one, else beside the open file, with a free name (`free()` in `tree.ts`). `#image("…")` is inserted, and a small field at the cursor asks for the name: it renames file and text together. Undo takes the text away; the file stays.
- An image together with text in the clipboard (Word, Excel) counts as text.
- A copied table (HTML in the clipboard) becomes `#table(…)`, its text escaped. Cmd/Ctrl+Shift+V still pastes plain text.
- A web address over selected text becomes `#link("…")[…]`. All of it only in markup, not in code or formulas: a small question `mode(path, pos)` to the core.

**6. Writing keys** (new `src/lib/editor/write.ts`)
- Cmd/Ctrl+B and I set and remove `*…*` and `_…_`, in markup only, with several cursors too.
- Enter goes on with `-`, `+`, `1.` and `/` lists; on an empty item it ends the list. Whether it is a list is read from the colours already there (`typ-marker`), so Enter never waits.

**7. Tabs, after the OK** (new `src/lib/tabs.ts`, `components/Tabs.svelte`; `workspace.svelte.ts`, `d/[id]/+page.svelte`)
- `tabs.ts` is the plain logic: one preview tab that the next file replaces; editing, a double click or making the file keeps it. Closing goes to the tab used last. Deleted files disappear from it.
- `ws.open` stays the one way to open a file and tells the tabs, so jumps and the file list need no change of their own.
- Order and kept tabs are remembered per document in this browser, for the last 50 documents.
- Middle click or × closes, dragging sorts. Browsers keep Cmd/Ctrl+W for themselves.
- The history page doesn't get tabs.

**8. Quick open, after the OK** (new `components/QuickOpen.svelte`; `TopBar.svelte`, core question `outline()`)
- Cmd/Ctrl+P instead of the browser's print. One field for files (used last first), headings and commands.
- `outline()` lists the headings of all `.typ` files from their syntax. Round 7 uses it again.
- The commands are those of the ⋯ menu, from one list for both, with the same rights.

**9. Preview follows the cursor, after the OK** (`Preview.svelte`, `prefs.svelte.ts`)
- Off at first, remembered per browser. After a pause in moving or typing it uses `ws.reveal()`, and scrolls only when the place isn't visible.

**10. Finish**
- README (what it can do, a table of the keys), CLAUDE.md, `docs/design-round-6.md`. `MIGRATIONS.md` stays as it is.
- All suites in both browsers, the typing benchmark, one fresh reviewer agent for the whole branch as in the rounds before, one fix pass.
- Then ask before pushing and deploying.

## Order

Step 0 → artifact → tasks 1 to 6 without their new look while Markus looks at it → the look of 1, 2, 3 and 5, then 7 to 9 after the OK → 10.

## Review focus

1. Documentation of a package or co-writer with HTML or `javascript:` links in it: nothing runs.
2. Several cursors while somebody else types in the same file, and undoing that: only one's own.
3. Hover and hints in a text that doesn't compile right now, in a long thesis: typing doesn't get slower.
4. Pasting an image offline, signed out, as a reader, or when the name is taken: a clear message, nothing half done.
5. A file in a tab is renamed, deleted or replaced by somebody else.

## Verification

- `cargo test --release`: hover and hints for Typst's own, own, imported and package functions; tidy blocks old and new; broken text; emoji before the place; headings of several files.
- `bun test`: tabs, paste conversion (merged cells, special characters, quotes), list and bold logic.
- Browser, both: each task once as a user would do it, with keyboard and mouse; pasting an image until it is on the page; quick open with the file list hidden; a reader sees tabs and hover but can't paste.
- `bench/editor.ts` before and after, in the thesis: no slower than 72–76 ms, hints open included.
- Screenshots of every new state in both themes, compared with the artifact.
