# Round 7: long documents

Goal: finding one's way, sources, spelling and names in a document of many files. Screens are in the design artifact "Wolframe: long documents" and wait for Markus's OK; what has no screen is built meanwhile.

Rules as in round 6: tests first, Firefox then Chromium, scratch `DATA_DIR`, commits on `next`, nothing pushed or deployed without being asked, typing in the thesis stays at 72–76 ms.

## What it does

**1. Outline and words.** Below the file tree, for the whole document in the order it is printed in: from the main file through every `#include`. The heading the cursor is in is marked, a click goes there. Beside the title the number of words, with a selection "34 of 10,425 words"; beside each chapter its own. Words are counted in the text as written: without code, formulas, comments and the bibliography.

**2. Find and replace in all files** (Ctrl+Shift+F). Takes the place of the file list. Results by file, each with its line; replacing one, a file's, or all. One undo for all of it. Text files only.

**3. Sources.** `@` completes what is in the document, as now; its last entry is "Find a source…". One field for author, title or DOI: first what the document has, then what Crossref finds. Enter writes the entry into the document's `.bib` file and `@key` at the cursor. Without a `.bib` file it makes `refs.bib` and puts `#bibliography("refs.bib")` at the end of the main file. The same DOI is never added twice.

- The browser only talks to our server, which asks `api.crossref.org`, sending what was typed and nothing about the user.
- We write the BibTeX ourselves from Crossref's data, so keys are `turing1937` and special characters are right.
- Not in this round: Hayagriva files (`.yml`) can be read but not added to; books that only have an ISBN.

**4. Spelling**, German and English. A checker for Hunspell's dictionaries (`spellbook`, MPL-2.0) runs in the worker, so no text leaves the browser. The dictionaries are downloaded once by the server, like the fonts, and aren't part of the repo (German: GPL).

- The language is the document's `#set text(lang: "de")`, otherwise English. In a German document English words are fine too.
- Only prose is checked: no code, formulas, raw text, links, labels, words with digits, or words in capitals.
- A click with the right button on a marked word: suggestions, "Add to this document's words". Those words are for everybody in the document (`words`, a new map in the `Y.Doc`; copied with it, not in the ZIP).
- On and off in the ⋯ menu, per browser; on at first.

**5. Rename everywhere** (F2): labels with their references, functions, variables and parameters across files, keys of sources. A field at the cursor says in how many places. If the new name is taken, it says so and changes nothing.

- Renaming or moving a **file** in the list also changes the paths to it in `#include`, `#import`, `#image` and so on, with a message that has "Undo".

## Tasks

1. Core `prose.rs`: runs of prose with their places; words, selection, chapters. `outline()` in printed order.
2. Core `names.rs`: everything that is the same name (`places(path, pos)`), and paths to a file (`paths_to(path)`).
3. Core `spell.rs` with `spellbook`; the server's route for dictionaries; the worker loads them after the first page is there.
4. `src/lib/across.ts`: finding and replacing over all files, one undo.
5. `src/lib/server/sources.ts` + `src/lib/bib.ts`: Crossref, BibTeX, keys; reading the entries of a `.bib`.
6. After the OK: `Outline.svelte`, `FindAll.svelte`, `Sources.svelte`, spelling in the editor, the rename field.
7. README, CLAUDE.md, `MIGRATIONS.md` (the map `words`), `docs/design-round-7.md`; all suites, the benchmark with spelling on, one fresh reviewer, one fix pass.

## Review focus

1. A replace or rename while somebody else types: only what is still the same is changed, undo takes back only that.
2. What Crossref answers is foreign text: nothing in it can end the BibTeX entry or run in the page.
3. The search route: signed-in users only, one request at a time and a limit, no way to make the server ask other addresses.
4. Spelling and outline in the thesis: typing isn't slower, the memory of a phone or an old laptop isn't exhausted.
5. Rename with shadowed names, aliases (`import … : a as b`), the same name in another file that isn't the same thing.
