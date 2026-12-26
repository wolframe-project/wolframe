# Design of round 8

Approved by Markus on 2026-12-26: [Wolframe: tools in the text](https://claude.ai/artifact/Qx1WaYSHgTwNWCDrAy2RRr), version `1798310786-d078`.

- **Table window** over the source, the pages stay beside it; in a narrow window it takes the whole width. Every cell is in its place with its Typst source. What is written is in the text at once. A long cell is cut off after a few lines and opens as a large field while it is written in, with "Show in the source".
- **A cell that isn't complete** has a red frame and says what is missing. It goes into the document when it is complete.
- **"Insert a table…"**: a grid to choose the size from, then the same window.
- **Right click**: one menu for spelling, fixes, tables and tidying. Where none of them applies, and with Shift, the browser's own comes.
- **Problems**: "Fix" in the list, with a menu if there are several ways; the same under the message at the underlined place, and with Ctrl/Cmd+. at the cursor.
- **Colours**: a square before each. The field has a large area to pick from, hue and opacity, Hex, RGB and HSV, and Typst's own colours.
- **Tidying** only when asked. Its messages are "Already tidy" and "Not formatted, there is an error in line …".

Small things that follow from these and aren't in the artifact:

- "Done" with a cell that isn't complete goes to that cell first. A second "Done" closes the window, and the message has "Copy it" for the text that isn't in the document.
- If somebody removes the cell one is writing in, a message has "Copy its text". No cell is active then until one is chosen, so that nothing gets into another one.
- "Done" while the table has an error in it says so in the same way, if something isn't in the document.
- "That isn't a width: …" in the column's menu, "There is an error in it" in the window's head while the table can't be read, and "The text has changed meanwhile" when a fix no longer fits.

A screen, state or dialog that is missing there, or has to look different, goes into the artifact first and waits for an OK.
