# Design of round 1

Approved by Markus on 2026-12-24: [Wolframe: solo editor](https://claude.ai/artifact/BEZ7zqQ9wTTquH5vFyJEzo), version `1798067964-117b`; the eight boards added later (folder menu, Move to…, copy of a document, deleting a folder, the "in the trash" message, find and replace, "Preparing the preview…", "The preview stopped") on the same day, version `1798068313-6391`.

Decided with it:

- **Errors**: variant A, below the source pane only. (Variant B, a tab in the sidebar, is still on the canvas and isn't built.)
- **Dark mode**: pages stay white. "Dark pages" in the `⋯` menu turns them dark, remembered per browser, and is shown only while the app is dark.
- **Documents**: a row of recent ones, below it a file browser with folders (also inside folders) and tiles with each document's first page. Folders and first-page pictures are an addition to the round 1 plan.
- **Files**: a strict tree, folders first, an icon per kind of file, lines for the levels.
- Document settings are title, main file and delete. Code colours are Commonplace's muted ones.

A screen, state or dialog that is missing there, or has to look different, goes into the artifact first and waits for an OK.
