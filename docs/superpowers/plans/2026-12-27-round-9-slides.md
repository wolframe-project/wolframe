# Round 9: Slides

## Context

Slides can be written in Wolframe, but for the talk itself you still export a PDF and need another program for notes and a timer. Round 9 of the roadmap makes the talk possible in the browser: slides on the projector, and a presenter window with notes, next slide and timer on the laptop.

Markus's answers on 2026-12-27:

- **Setup:** one laptop, two windows. No phone.
- **Packages:** Touying, Polylux and plain Typst.
- **Extras:** laser pointer, drawing and magnifier, besides black screen, jumping to a number and an overview.
- **Time per slide:** kept, only for the presenter, and compared with earlier runs. The steps of a slide (`#pause`) count together.

## What it does

**1. Starting.** A "Present" button in the editor's top bar when the document has slides; for every other document it is in ⋯ and quick open. There is also "Present from this slide" (where the cursor is). Everybody who can open the document can present it, readers too. The presenter window opens in a window of its own.

**2. Slides window.** "Open the slides" in the presenter window opens it.

- **Chrome:** after its permission is given once, the window goes to the second screen in full screen.
- **Firefox** has no way to do that: drag the window over once, then F or a double click. The window says so until it is in full screen.
- **Only one screen:** "Present here" shows the slides in full screen in the presenter window, without notes.

**3. Presenter window.**

- The current slide large, the next step beside it, the notes below with a size that can be changed and is remembered
- Slide 7 of 24, step 2 of 3
- Clock, total time, time on this slide; with a planned length also what is left; with an earlier run how long this slide took then, and how far ahead or behind you are
- Buttons for everything that has a key

**4. Keys, the same in both windows**, so that a clicker works wherever the focus is:

| Key | What |
|---|---|
| → ↓ Space Page Down / ← ↑ Page Up | next / previous step |
| Shift+→ / Shift+← | next / previous slide, past its steps |
| Number, Enter | go to this slide |
| Home / End | first / last slide |
| O | overview of all slides |
| B or . | black screen |
| L / D / M | laser pointer / draw / magnifier; again or Esc puts it away |
| Ctrl/Cmd+Z, E | take back the last stroke / wipe the slide |
| S / P / R | start / pause / reset the time |
| F | full screen |

**5. Pointer, pen, magnifier.** Used with the mouse on the current slide, in either window; the projector shows the same.

- Pen: three colours. A drawing belongs to a slide with all its steps, is still there when you go back, and is gone when the presentation ends. It never gets into the document.
- Magnifier: drag a frame, and that part fills the projector, still sharp.

**6. Time per slide.**

- It starts with S or a click on the clock. If that is forgotten, it starts with the first step forward, and the first slide then has no time.
- A slide visited twice counts both times. Black screen counts, a pause doesn't.
- "End" shows a list: slide, time, difference to the run before, with "Copy" and "Delete this run". Earlier runs can be opened in the presenter window before starting, and one of them chosen for comparison (at first the last one).
- Runs under 30 seconds or with only one slide aren't kept.

**7. Notes.**

- **Touying:** `#speaker-note[…]`, as it is. Planned length: `pdfpc.config(duration-minutes: …)`, or typed into the presenter window.
- **Everywhere else:** `#metadata("…") <speaker-note>` on the page. Quick open has "Insert a speaker note", which writes the right one for the document.
- **Polylux 0.4.0:** its own `pdfpc.speaker-note` stops with an error in Typst 0.15 (it compares a type with a string). Its slides and steps are read; for notes the line above works.

## Decisions

- **What is presented stays as it was at the start.** Others can go on writing without the projector changing. The presenter window says "The document has changed" with "Take over"; if the new state doesn't compile, the old one stays.
- **Everything runs in the presenter window.** It has its own compiler and doesn't need the editor's tab. All pages are drawn ahead and sent to the slides window, so going on is immediate and works without internet once the slides are loaded.
- **The slides window only shows.** It gets pages and state over a `BroadcastChannel` with a random name for each presentation, and sends back keys and mouse. It never gets the notes.
- **Reloading either window loses nothing:** slide, time and drawings are kept in `sessionStorage`, and the slides window keeps its last picture until the presenter is back.
- **Slides are grouped by the packages' own marks** (`<pdfpc>`: `NewSlide`, `Overlay`, `LogicalSlide`), but the page always comes from Typst itself (`introspector.page`), because Polylux writes the page counter there. A page without a mark in such a deck belongs to the slide before it (text that ran over). Without marks every page is a slide.
- **Notes are read as text and drawn by us** (paragraphs, lists, bold, italic, code; formulas as source), so that they wrap and their size can change. Only `textContent`, as for documentation.
- **Runs are compared by the slides' titles in their order**, so a new slide in the middle doesn't shift the rest.
- The screen stays on while presenting (Wake Lock, where the browser has it).
- No new dependency.

**Not in this round:** phone as a remote, transitions between slides, presenting an older version, drawings kept or exported. Touying's `show-notes-on-second-screen` prints notes beside the slide and would show them to everybody: the help says to leave it off.

## Database

New table `runs`: `id, doc, user, at, seconds, data` (JSON: title and seconds of each slide). `purge()` in `server/docs.ts` deletes it with the document. An older version of Wolframe runs on with it. Goes into `MIGRATIONS.md`.

## Design artifact "Wolframe: slides", light and dark

Nothing with a screen is built before Markus's OK.

- Editor: "Present" in the top bar, wide and narrow; the entries in ⋯ and quick open
- Presenter window: before starting (with earlier runs, planned length); running; without notes; last slide; behind time; black screen; "The document has changed"; slides window closed; narrow window
- Pointer, pen with its colours, magnifier: presenter window and projector side by side
- Overview; typing a number
- Slides window: before full screen in Firefox, waiting for the presenter
- After the end: the list with times and comparison; the first run, with nothing to compare
- No slides yet: the document has never compiled

## Tasks

**1. Core.** New `core/src/slides.rs`: `Core::slides()` returns for each slide its pages, title (first heading on it), notes per step, `hidden`, and once the planned length. It queries `<pdfpc>` and `<speaker-note>` from the last document that compiled. Notes become the small tree of `docs.rs` (`Block`, `Inline`). `Compiled` gets `slides: bool` from the label count, for the button. `wasm.rs`, `core/worker.ts` (`ops`), `core/types.ts`, `client.svelte.ts`. Tests with Touying 0.8.0 and 0.8.1, Polylux 0.4.0 and plain pages: `#pause`, a slide that runs over two pages, hidden slides, handout, title slide and appendix with frozen counters, notes on one step only.

**2. Server.** Table `runs`; `server/runs.ts`; routes `/api/doc/[id]/runs` (list, add) and `/runs/[run]` (delete), through `need(…, 'read')` and only ever the user's own. Limits: 1,000 slides, 200 characters a title, the last 50 runs of a user per document. A run that can't be sent stays in `localStorage` and is sent the next time.

**3. Logic without screens**, each with unit tests:
- `src/lib/talk.ts`: steps and slides, going on, jumping, what a key does
- `src/lib/times.ts`: time per slide, pause, comparing runs, ahead or behind
- `src/lib/stage.ts`: what the two windows say to each other, checked on arrival
- `src/lib/present.svelte.ts`: opens the document (`openDoc`), freezes it and takes over changes (`become()` from `history.ts`, as in `past.svelte.ts`), compiles, draws ahead

**4. After the OK: screens.** `routes/d/[id]/present` and `routes/d/[id]/slides`; components `Slide.svelte` (a page, with drawings, pointer and frame on top), `Notes.svelte`, `Overview.svelte`, `Times.svelte`. `Page.svelte` takes anything that has `svg()` instead of the whole compiler, and never turns slides dark. Links on a slide go to their slide.

**5. After the OK: ways in.** `TopBar.svelte` (button, `commands`), "Insert a speaker note" through `ws.change()`, entries in `src/lib/help.ts`, a page name for feedback with `hereIs()`.

**6. Finish.** README with its keys, `MIGRATIONS.md`, CLAUDE.md, `docs/design-round-9.md`, the roadmap. All suites, the typing benchmark, one fresh reviewer agent, one fix pass, screenshots compared with the artifact. Then ask before pushing and deploying.

**Order:** this plan to `docs/superpowers/plans/2026-12-27-round-9-slides.md` → artifact → 1 to 3 while Markus looks at it → 4 and 5 after the OK → 6. Tests first, commits on `next`, scratch `DATA_DIR`.

## Review focus

1. Something that is only for the presenter gets onto the projector: notes, times, a message, an error.
2. The talk stops: a window reloaded or closed, no internet, signed out, compiler crashed, computer asleep.
3. Slides grouped wrongly, or a note at the wrong slide, in one of the three kinds of documents.
4. Times: pause, going back, reload and a sleeping computer add up to the total.
5. Somebody sees another person's runs, or runs of a document they can no longer open.
6. A clicker's key arrives twice, or not at all because of where the focus is.
7. Typing gets no slower because of the question whether there are slides.

## Verification

- `cargo test` and `bun test`: grouping, notes, keys, times, comparison, messages between the windows, routes as owner, reader and stranger, purge.
- New `tests/browser/slides.ts`, Firefox then Chromium: open both windows, go through a Touying deck by keyboard in each; same slide in both; no note anywhere in the slides window's DOM; somebody else writes meanwhile and nothing changes until "Take over"; reload each window in the middle; go offline and on to the end; draw, point and magnify, and compare the places in both windows; end, and find the run next time.
- Placing on the second screen can't be tested here with two real screens in a browser test: the calls are tested with made-up screens, and **Markus tries it once with a projector or monitor**, in Firefox and Chrome.
- One of Markus's own decks (`BA2026/final-talk`, Touying 0.8.0), copied into a scratch document: slides, steps and titles are right.
- The other browser suites, and the typing benchmark compared with the last one (Firefox 77 ms, Chromium 71 ms).

## Changed while building

- **No comparison during the talk** (Markus: it puts pressure on). What a slide took before is only shown afterwards, beside the last talk, the average, or nothing; `times.ts` has no "ahead or behind".
- **Touying's slides** are found by its `touying-new-slide`, not by the `pdfpc` marks, which are wrong for slides that run over.
- **`Page.svelte` stays as it is.** Slides have `Slide.svelte`: images are taken out of the pages (`drawn.ts`) and shared, or Firefox needs a second and more for some pages. Canvases painted ahead were measured and gain nothing: a slide costs about 11 ms, the rest is the browser's own frame.
