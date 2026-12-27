# Design of Git

Approved by Markus on 2026-12-27: [Wolframe: Git](https://claude.ai/artifact/MneFjorbYSzBh5aaQmFD3c), version `1798392497-b98b`.

- **Git button** in the top bar, only in connected documents and for who can write, with a blue dot while something isn't committed or pushed. "Git…" is in ⋯ and in quick open, for the owner also before connecting.
- **The window**: what isn't committed and a message, then pull and push side by side, then the last commits. The rest is in its own ⋯.
- **Connecting** goes from the address to the key to the test. A server that isn't known shows its fingerprint before that.
- **Pulling** first says what will change. Places where both sides have changed the same thing are decided in a large window, both versions side by side; "Pull" is there when all are.
- **All documents**: "Git for my documents…" in ⋯ of the documents page, for a team while it is open.

Small things that follow from these and aren't in the artifact:

- "3 files with a dot at the start of the name stay out" below what isn't committed, and "2 files a document can't hold stay only in the repository" before a pull. With other reasons it says "…stay out: a dot at the start of the name, or too large for Git".
- "A repository of its own…" in ⋯ of the window when the document is in the repository with all documents; "Show the key…" and "Disconnect…" are then only on the documents page.
- "Show the key…" is the step with the key from connecting, with "Back" and the test.
- When somebody has written meanwhile, it says "Somebody has just changed this here": who it was isn't known for certain.
- If there is something newer in the repository when a pull is confirmed, what it would do is shown once more, with the choices that still fit, and a message says so.
- What went on after the window was closed says so in a message at the bottom.
- "Disconnect…" asks in a dialog over the window.

A screen, state or dialog that is missing there, or has to look different, goes into the artifact first and waits for an OK.
