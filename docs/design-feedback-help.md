# Design of feedback and help

Approved by Markus on 2026-12-27: [Wolframe: feedback and help](https://claude.ai/artifact/Dr78xN4ZGs7SaRrED9rDiK), version `1798367483-8d2a`.

- **Feedback button** beside ⋯ on every page; in the history, which has no ⋯, at the end. The dialog: Problem, Idea or Other, one text field, a picture, and in a document the copy: not ticked at first, but "Highly recommended". "What is sent along" can be opened and shows everything.
- **For admins** a red dot on ⋯ and the number of new messages at "Feedback" in it. The list has "Open" and "Done"; a message has "Done", "Download the copy", "Copy as text" and "Delete…".
- **Help** is a panel over the preview that stays open while one writes; in a narrow window it lies over everything. Search first, then the tour, then the entries in groups, and at the end the way to feedback.
- **Tour**: a card at each place, the rest is darker. It is offered once in each browser by a small card at the question mark, and never starts by itself.
- **Error page** with a way back and one to feedback.

Small things that follow from these and aren't in the artifact:

- "Sign in" in the dialog when the login has ended, and "The copy can't be made: …" when a file can't be loaded.
- The help says "A few stops" instead of seven: the tour leaves out what isn't on the screen, as the list of files in a narrow window.
- "Nothing done yet" in the empty list "Done", and "Nothing found" when searching.
- What somebody can do decides what tour and help say: readers hear nothing about writing or replacing, and only an owner that they can add people.
- While feedback is sent nothing in the dialog can be changed, and Escape doesn't close it; "Cancel" stops it, and the text stays.
- The row "Copy" names the packages that are in it.
- F1 a second time closes the help, and the focus goes back to where it was.

A screen, state or dialog that is missing there, or has to look different, goes into the artifact first and waits for an OK.
