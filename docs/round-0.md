# Round 0: measurements (2026-12-23)

Question: is Typst in the browser fast enough to build the editor on it? Goal: under 200 ms from a keystroke to the visible page updated, typing never blocked, memory level after 1,000 edits.

**Chromium: yes. WebKit (the engine of Safari and every iPad browser): no, about 480–560 ms.**

Measured with `bun bench/run.ts` on an M2 Pro (16 GB), headless Chromium 161 and Playwright's WebKit 27.2. Each time runs from sending one edit to the worker until the page has been painted. Median / 95th percentile / slowest, in ms.

| | Chromium | WebKit |
|---|---|---|
| Thesis (60 pages, 6 files), typing in chapter 3 | 68 / 83 / 135 (n=200) | 559 / 689 / 1093 (n=200) |
| … a new heading there and back (outline, 9 pages change) | 61 / 83 / 83 (n=20) | 474 / 707 / 707 (n=20) |
| Touying deck (76 pages), typing | 50 / 51 / 53 (n=200) | 219 / 293 / 381 (n=60) |
| … a new slide there and back (all pages change) | 91 / 351 / 351 (n=20) | 422 / 1913 / 1913 (n=20) |
| First compile of the thesis | about 600 | 2,800–8,100 |
| Longest block of the main thread, thesis | 39 | 358 |
| PDF of the thesis | 121 | 468 |

- WebKit thesis typing (n=200) and PDF were measured with a cache age of 10, the rest of WebKit's figures with 10 or 2. Three short runs (n=20) with 2 gave medians of 473–498.
- **Where WebKit's time goes**: compiling about 210 ms (Chromium 35), drawing and painting the page about 260 ms (Chromium 26).
- **WebKit was unreliable here**: some runs didn't finish in the time given, one not even its first compile in 45 s. Not explained yet. This is Playwright's headless build, not Safari, so Safari itself has to be measured before drawing conclusions about it.
- **Pages as `<img>`** instead of inline SVG: no gain in Chromium (median 88 against 80 in runs back to back), and the WebKit run didn't finish.
- **Memory** (Chromium, thesis): 123 MB at the start, 198 MB after 500 and after 1,000 edits. Typst's cache decides this: kept for 10 compiles it was 499 MB, for 5 it was 311 MB; 2 was no slower, so 2 is the default.
- **Download**: 27.6 MB of WASM, 10.2 MB with gzip, 8.3 MB with brotli; once, then cached.
- Completion took 1–2 ms and highlighting 5,000 characters under 1 ms in Chromium, both in the worker.

The other machine load during the measurements was moderate (load average 7–11 on 10 cores), so quiet-machine figures may be a little better.

## Firefox, and patching pages (later the same day)

Markus writes in **Firefox first, then Chrome**; Safari and the iPad aren't a goal. Playwright's headless Firefox 162.0.1 (his own is 162.0.1 too), same machine and documents.

**Both browsers meet the goal, if only the changed parts of a page are replaced** (`patch()` in `bench/page.ts`, `bun bench/run.ts firefox thesis patch`). Median / 95th percentile / slowest, in ms:

| | Firefox, whole page replaced | Firefox, patched | Chromium, patched |
|---|---|---|---|
| Thesis, typing | 94 / 111 / 554 (n=200) | 58 / 65 / 145 (n=250) | 50 / 54 / 56 (n=200) |
| … a new heading there and back (n=20) | 93 / 120 / 120 | 93 / 115 / 115 | 65 / 82 / 82 |
| Touying deck, typing (n=100) | 40 / 44 / 45 | 37 / 43 / 43 | not measured |
| … a new slide there and back (n=20) | 106 / 410 / 410 | 104 / 407 / 407 | not measured |
| Longest block of the main thread, thesis typing | 463 | 92 | 21 |

- **Replacing the whole page froze Firefox for about half a second** in each of six runs of 200–250 edits, as inline SVG and as `<img>`. Presumably it was collecting the thrown-away elements; with patching it didn't happen in any of three runs of 250.
- A new slide is over 200 ms only the first time (about 400 ms, all of it compiling, in the worker).
- The patched page was identical to one drawn afresh after each of 60 edits (text, formulas, headings, markup), in Firefox (thesis and deck) and Chromium (thesis).
- First compile of the thesis: about 550 ms. WASM memory: 123 MB at the start, 198 MB from 100 to 1,000 edits.

## The real editor (round 1, 2026-12-24)

Measured with `bun bench/editor.ts [firefox|chromium] [thesis|slides] [end]` in the built app: from a letter typed in CodeMirror, through Yjs and the worker, until the page is painted. Same machine and documents, headless. Median / 95th percentile / slowest, in ms.

| | Firefox | Chromium |
|---|---|---|
| Thesis, typing inside a paragraph (n=100) | 76 / 82 / 114 | 72 / 77 / 88 |
| Thesis, at the end of a paragraph, with `#strong[…]` (n=80) | 73 / 110 / 133 | 73 / 98 / 180 |
| Touying deck, typing (n=100) | 60 / 63 / 375 | 58 / 60 / 311 |
| Touying deck, at the end of a paragraph (n=80) | 60 / 378 / 408 | not measured with the final code |
| Longest block of the main thread, thesis | 54 | 36 |

**The thesis meets the goal in both browsers.** Two things had to be fixed for it:

- **Text that changes no page emptied Typst's cache**: a space at the end of a paragraph, or code that is wrong until it is finished. The next letter then laid out nearly everything again (up to 498 ms). Such compiles now hardly count for the cache; memory stayed at 198 MB over 300 edits with an error.
- **A closing bracket typed over** went to the core as a deletion and an insertion, and Typst read the whole file anew in between (about 370 ms). It is one edit now.

**Known limit, the deck**: about one letter in ten at the end of a paragraph takes 300–400 ms, mostly the first one after a space. Typst runs out of numbers for the parts of the text there and numbers most of the file again, so 42 of 76 pages are laid out anew. This is inside Typst; the main thread isn't blocked by it (6 ms), so typing itself doesn't stutter.

## After round 4

Again the thesis, typing inside a paragraph (n=50, median / p95 / slowest in ms):

| | Firefox | Chromium |
|---|---|---|
| Alone | 76 / 78 / 94 | 72 / 76 / 85 |
| While somebody else types in the same file | 76 / 110 / 111 | 73 / 102 / 107 |

## After round 6 (2026-12-26)

Typing in the thesis, 60 pages, 100 letters, median (p95) in ms, the same computer one after the other:

|                                                     | Firefox | Chromium |
| --------------------------------------------------- | ------- | -------- |
| Before round 6                                      | 73 (78) | 72 (77)  |
| After                                               | 73 (81) | 72 (76)  |
| Inside a call: hint shown, preview follows (`hint`) | 60 (61) | 58 (60)  |

The last row is in another place of the text, so it isn't faster because of the hint.

## After round 7 (2026-12-26)

The same measurement, both rounds in turn on the same evening, three runs in Firefox and two in Chromium. Median of each run, in ms:

|         | Firefox    | Chromium |
| ------- | ---------- | -------- |
| Round 6 | 77, 77, 77 | 72, 72   |
| Round 7 | 77, 71, 77 | 73, 72   |

So the 77 instead of 73 is the computer that evening, not the code. Without outline and spelling (`plain`) it is the same: 77 and 72.

## After round 8 (2026-12-26)

The same measurement, both rounds in turn on the same evening, two runs each. Median of each run, in ms:

|         | Firefox | Chromium |
| ------- | ------- | -------- |
| Round 7 | 76, 76  | 72, 72   |
| Round 8 | 76, 76  | 72, 72   |

- **Size of the compiler** (WASM): 28.7 MB instead of 28.2 MB, for the formatter, fixes, colours and tables.
- **A table with 1,000 cells** opens in the window in about 0.1 s, and a letter written in a cell is on the screen after 16 ms (median) in both browsers.
- **Tidying changes no page:** compared as SVG for the thesis (60 pages) and ten templates from Typst Universe with the source of their packages (38 pages). The slides were tidy already.
