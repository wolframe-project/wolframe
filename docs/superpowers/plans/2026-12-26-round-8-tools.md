# Round 8: tools in the text

## Context

Rounds 0 to 7 are live. Round 8 of the roadmap brings the tools that change text for the writer: a formatter, fixes for errors at a click, colours that can be seen and picked, and the table editor Markus asked for ("tables should still be normal text, but on a right click a window opens where each cell has its location visually").

Markus's answers on 2026-12-26:

- **Table editor:** what is written in a cell is in the text straight away. Besides cells, rows and columns it can do all four: merge and split, header row, alignment and widths, new tables and pasting.
- **Formatter:** only when asked, never by itself.

Nothing changes in the database, the server or the shape of a document.

## Rules for this round

- Screens go into a design artifact first and wait for Markus's OK. The parts without screens are built meanwhile.
- Tests first. Firefox, then Chromium. Scratch `DATA_DIR`. Commits on `next`; nothing is pushed or deployed without being asked.
- Typing in the thesis stays as fast as round 7, measured in turn on the same evening.
- Every change made for the writer is one Ctrl+Z, and touches only the characters that differ, so that cursors of co-writers stay where they are.

## What it does

**1. Formatter.** Shift+Alt+F, "Format this file" in the list of commands, and "Format" at a right click.
- With a selection only that part (typstyle takes the smallest whole piece around it), otherwise the file.
- typstyle's standard: 80 characters, 2 spaces. Lines of paragraphs stay as they were broken. `// @typstyle off` is respected.
- With a syntax error nothing changes and a message says where the error is. "Already tidy" if there is nothing to do.

**2. Quick fixes.** A "Fix" button in the list of problems, the message with its fixes when the pointer is on an underlined place (today only the list shows messages), and Ctrl/Cmd+. at the cursor. If there are several, they are listed; nothing is fixed without a click.

| Problem | Fixes offered |
|---|---|
| Unknown name | The closest known name; importing it, if another file of the document defines it |
| Unknown name in a formula (`kin`) | As text `"kin"`, as letters `k i n`, the closest symbol; `#none` and the like |
| `a-b` read as one name | `a - b` |
| Number without a unit | `12pt` |
| `&&`, `\|\|`, `!`, `~=`, `#` in code, a space before `(` | What Typst writes instead |
| Markdown habits: `**bold**`, `# Heading` | `*bold*`, `= Heading` |
| `*`, `_` or `$` that is never closed | Escaped, `\*` |
| Label, file or font that doesn't exist | The closest one there is; for a missing `@key` also "Find a source…" |

**3. Colours.** A small square before every colour written in the code: `rgb("#1e6fd9")`, `luma(…)`, `oklch(…)` and so on, and Typst's own names (`red`, `navy`), unless the document gives that name another meaning. A click opens a field with Typst's named colours, the hex value and the browser's colour picker. A picked colour is written as a name or `rgb("#…")`; transparency stays. Readers see the squares but can't click them.

**4. Table editor.** A right click in a `table` or `grid` offers "Edit table…"; also in the list of commands when the cursor is in one.
- The window lies over the source; the preview stays visible beside it and shows the result while writing. In a narrow window it takes the whole width.
- Every cell is in its place, merged ones too, with its Typst source in it (`*bold*`, `$x^2$`). A cell that is code shows as code.
- Tab, Enter and arrows go from cell to cell; Shift+arrows or dragging select several.
- Rows and columns: add, remove, move by dragging. Merge and split. First row as header. For each column left, centre or right, and its width (`auto`, `1fr`, a length).
- "Insert a table…" in the list of commands: choose the size, then the same window. Cells copied from Excel, a website or Typst paste from the chosen cell on, and the table grows if needed.
- What the window doesn't know (lines, colours, comments, other arguments) stays in the text untouched. If a change can't keep it, that button is off and says why.
- Tables whose cells are made by code (`..data.map(…)`, a loop, unknown number of columns) don't open; the entry is grey and says why.
- Text that would break the table (an open bracket) stays in the cell, marked, and reaches the document when it is complete.

**Right click:** one menu for all of it: suggestions for the misspelt word, fixes, "Edit table…", "Format". Where none of them applies the browser's own menu comes as today, with Shift it always does.

## Design artifact "Wolframe: tools in the text", light and dark

- Table editor: plain, a cell being written, several cells selected, merged cells, header, column menu (alignment, width), a cell with incomplete text, somebody else in the table, a table that can't be edited, narrow window
- "Insert a table…"
- Right click menu: on a word, on a problem, in a table, all at once
- Problems with "Fix", with several fixes; the message at the underlined place
- Colour squares in the text, and the field with the colours
- Messages of the formatter

## Tasks

**1. Formatter in the core**: `core/src/tidy.rs` with `typstyle-core = "=0.15.4"` (Apache-2.0, needs exactly our `typst-syntax` 0.15.1). `format(path, from, to)` gives the new text or where the error is. The browser turns it into small changes with `presentableDiff`, as `src/lib/editor/diff.ts` does. The size of the WASM (28.2 MB now) is written down before and after.

**2. Fixes in the core**: `core/src/fixes.rs`. `Diagnostic` in `core/src/lib.rs` gets `fixes: [{ label, changes }]`, worked out from the message and the syntax tree, for the first 50 problems. Names come from `names.rs`, labels from its `labels()`, relative paths from its `relative()`. Before a fix is applied the browser checks that the text is still the one it was made for.

**3. Colours in the core**: `core/src/colours.rs`, `colours(path, from, to)` for what is visible. Only calls whose arguments are plain values are worked out (`eval_string`), never code of the document. Asked for after a pause, like spelling.

**4. Tables in the core**: `core/src/table.rs`.
- `table(path, pos)`: the innermost table around a place, with columns, widths, alignment, header, every cell with its place, its span and where its text is, and what can't be done with it.
- `table_edit(path, pos, op)`: write a cell, insert, remove or move rows and columns, merge, split, header, align, width, paste. It answers with changes to the text and which cells are selected afterwards. All logic is here, so it is tested without a browser.

**5. Browser side without screens**: `wasm.rs`, `core/types.ts`, `client.svelte.ts` for 1 to 4. Changes go through `view.dispatch`, or `ws.step()` if another file is touched. `cells()` in `src/lib/editor/convert.ts` reads what is pasted.

**6. After the OK**
- `src/lib/components/TextMenu.svelte` replaces `SpellMenu.svelte`.
- `Problems.svelte` and `src/lib/editor/fixing.ts`: buttons, message at the underlined place, Ctrl/Cmd+.
- `src/lib/editor/colours.ts` and `ColourField.svelte`.
- `TableEditor.svelte` and `src/lib/table.svelte.ts`: the place of the table is a `Spot` (`spot.ts`), the table is read again after every change by anybody; the cell being written keeps its cursor.
- Commands in `TopBar.svelte`.

**7. Finish**: README (features, keys), CLAUDE.md, `docs/design-round-8.md`, a line in the roadmap; `MIGRATIONS.md` stays as it is. All suites in both browsers, the typing benchmark, one fresh reviewer agent for the whole branch as in the rounds before, one fix pass. Then ask before pushing and deploying.

## Order

This plan to `docs/superpowers/plans/2026-12-26-round-8-tools.md` → artifact → tasks 1 to 5 while Markus looks at it → 6 after the OK → 7.

## Review focus

1. Two people in the same table: writing in two cells, in the same cell, one removes the row the other writes in. Nothing is lost or lands in the wrong cell, and undo takes back only one's own.
2. Tables with merged cells, header, footer, lines, comments, trailing content (`table(…)[a][b]`) and nested tables: a change in the window never alters anything else.
3. Formatting changes how the document looks: compared page by page for the thesis, the slides and the templates.
4. A fix for an old error after the text has changed; a fix that would hide another name.
5. Typing speed with squares and fixes on; a very large table (1,000 cells).

## Verification

- `cargo test --release`: every row of the fixes table; each table operation, then read again and compared; formatting twice gives the same as once, and the pages (SVG) stay the same; places with emoji before them; broken text.
- `bun test`: pasted cells, changes from the formatter.
- Browser, both, new `tests/browser/tools.ts`: each feature once as a user would do it with keyboard and mouse; two browsers in one table; a reader sees squares and messages but can't change anything.
- `bench/editor.ts` for round 7 and round 8 in turn.
- Screenshots of every new state in both themes, compared with the artifact.
