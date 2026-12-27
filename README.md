# Wolframe

A self-hosted editor for [Typst](https://typst.app): text on the left, the finished pages on the right, updated while you type. Typst runs in the browser, the server only keeps the documents.

- Writing together: share a document or work as a team, see each other's cursors, and who is in which file
- A history: who changed what, with the changes marked and the pages of that time; bring back a version or a single file
- Git: commit, push and pull a document, or all of them, with a repository of your own
- Documents in folders, search in titles and text, ZIP in and out, a trash for 30 days
- Several files per document, pictures, your own fonts, packages from Typst Universe
- Own packages: write a layout once, `#import "@your-name/package:1.0.0"` in every document, start new ones from its template
- Completion, errors with their place, jumps between text and pages; the documentation of Typst and of your own functions ([tidy](https://typst.app/universe/package/tidy)) where the pointer is
- A window for tables, where every cell is in its place; fixes for errors at a click; colours that can be seen and picked; tidying the source
- Tabs, quick open, several cursors; pictures and tables straight from the clipboard
- For long documents: an outline with word counts, find and replace in all files, sources by author, title or DOI, spell check for German and English, new names for labels, functions and files everywhere at once
- Keeps working offline or after the login has ended, and sends the rest later
- Help in the editor with every feature and its keys, and a short tour; a button on every page to tell the admins what is wrong or missing
- Slides (Touying, Polylux or plain pages): present from the browser, with a window of your own for notes, the next step and the time
- PDF export

For Firefox and Chrome. Safari was much slower in tests ([measurements](docs/round-0.md)).

> **No login in the app.** Wolframe takes the user's name from [Authelia](https://www.authelia.com) through the reverse proxy. It doesn't start without `PROXY_SECRET`, and answers nobody who doesn't send it.

## In the editor

Ctrl is Cmd on a Mac. The question mark at the top, or F1, shows all of this in the editor, too: it can be searched and stays open while you write. "Show me around" there is a tour of a minute.

| Keys                          | What they do                                                                  |
| ----------------------------- | ----------------------------------------------------------------------------- |
| Ctrl+P                        | Quick open: files, headings, commands                                         |
| Ctrl+click                    | To the definition                                                             |
| Ctrl+J                        | Show the place in the pages; a click on a page goes back                      |
| Ctrl+Shift+Space              | The parameters of the call the cursor is in (they also come with `(` and `,`) |
| Ctrl+B, Ctrl+I                | Bold, italic, and back                                                        |
| Ctrl+D                        | One more cursor at the next place with the same word                          |
| Ctrl+Alt+↑/↓, Alt+click, drag | One more cursor above, below or anywhere; Alt+drag marks a column             |
| Ctrl+F                        | Find and replace in this file                                                 |
| Ctrl+Shift+F                  | Find and replace in all files                                                 |
| F2                            | Another name for a label, function, variable or source, in all files          |
| `@`                           | Cite: what the document has, and "Find a source…"                             |
| Shift+Alt+F                   | Tidy what is selected, otherwise the file                                     |
| Ctrl+.                        | How the error at the cursor can be fixed                                      |
| Right click                   | On a marked word, an error or a table: what can be done there                 |
| Enter in a list or `///`      | Goes on with it; on an empty item it ends the list                            |

- **Pasting:** a picture goes into the folder `images` or `img` if there is one, otherwise beside the file, and asks for its name. A table from a web page or a spreadsheet becomes `#table(…)`, an address over selected text a link. With Shift it is pasted as plain text. A picture can also be dropped where it should go.
- **Documentation of your own functions:** write it in `///` lines above the function and its parameters, as [tidy](https://typst.app/universe/package/tidy) wants it. Typing `///` above a function offers to write them all.
- **Errors** say what is wrong when the pointer is on them, and where Wolframe knows a way out, "Fix" is beside them. Nothing is fixed without a click.
- **Colours** in the code have a small square before them. A click on it opens a field to pick another one.
- **Tidying** breaks code at 80 characters and leaves the lines of paragraphs as they are ([typstyle](https://typstyle-rs.github.io/typstyle/)); after `// @typstyle off` it leaves the next piece alone. It never happens by itself.
- **The browser's own menu** comes at a right click everywhere else, and with Shift everywhere.
- **"Follow the cursor"** at the end of the zoom bar keeps the place you write at in view.

## Tables

A table is normal text. A right click in one and "Edit table…" opens a window over the source that shows every cell in its place; "Insert a table…" in quick open makes a new one.

- **What is written in a cell** is in the document at once, as Typst source: `*bold*`, `$x^2$`. A cell that isn't complete, such as one with an open bracket, waits until it is, and says so.
- **Keys:** Tab goes to the next cell, and from the last one into a new row; Enter goes down, Shift+Enter is a new line, Escape closes the window; Shift+arrows or dragging select several cells. Shift+Tab from the first cell, or with several selected, goes to the buttons.
- **Rows and columns** have a handle at the edge: a click on it offers insert, remove and width, dragging it moves them. Cells can be merged and split, the first row can be the header, and what is selected goes left, to the middle or right.
- **Pasting** cells from a spreadsheet, a web page or another Typst table fills from the chosen cell on, and the table grows if it has to.
- **Everything else in the table** (lines, colours, comments) stays as it is; lines with a number (`hline(y: 2)`) move along. What can't be done without breaking it is switched off and says why. Tables whose cells are made by code (`..data`, functions that merge cells, `#set table(columns: …)`) can only be changed in the text.

## Long documents

- **Outline:** below the files, all headings in the order they are printed in, through every `#include "…"`. The number of words is that of the text itself: no code, formulas, comments or bibliography. With a selection it says how many are selected.
- **Changes in several files** (replace all, a new name, a new source) are one step: Ctrl+Z takes all of it back, in its order with what you typed, as does "Undo" in the message. Only what you changed goes back, not what others wrote since.
- **A new name** isn't given if something else would then mean something else. Calls that can't be followed (a function that is itself a parameter, or in a dictionary) keep the old name of a parameter; the field says so. If a file gets another name or folder, the paths to it in the text change too.
- **Sources** come from [Crossref](https://www.crossref.org), which can take some seconds. The server asks, and sends only what was typed. A new one goes into the `.bib` file of the document; without one, `refs.bib` and the bibliography at the end of the main file are made. Sources in a `.yml` file can be cited, but not added to.
- **Spelling** is checked in the browser, no text is sent anywhere. The language is that of `#set text(lang: "de")`, otherwise English; in German text English words are fine too, other languages aren't checked. Words added to a document hold for everybody who writes in it. The ⋯ menu switches it off for this browser. The server downloads the dictionaries once.

## Slides

"Present" at the top (for a document with slides) or in the ⋯ menu opens the presenter's window: the slide, the next step, your notes, the time. "Open the slides" there opens the window for the projector. Everybody who can open a document can present it.

- **On the projector:** Chrome puts the window on the second screen by itself, once you have allowed it. In Firefox drag it there and press F. With one screen, "Present here" shows the slides in full screen, without notes.
- **The slides stay as they were at the start**, whoever goes on writing; "Take over" fetches the changes. Once they are there, the talk needs no internet. Either window can be loaded again and goes on where it was; only that needs the server.
- **Notes:** `#speaker-note[…]` with Touying, `#metadata("…") <speaker-note>` everywhere else, also with Polylux, whose own notes don't work with Typst 0.15. "Insert a speaker note" in quick open writes the right one. Leave Touying's `show-notes-on-second-screen` off: it prints them beside the slide.
- **Time:** "End" shows how long each slide took, beside your last talk or the average of all. The steps of a slide count together. Only you can see it; talks under 30 seconds aren't kept.

The keys are the same in both windows, so a clicker works in either:

| Keys during a talk               | What they do                                                |
| -------------------------------- | ----------------------------------------------------------- |
| → ↓ Space Page Down, ← ↑ Page Up | The next step, the one before                               |
| Shift+→, Shift+←                 | The next slide, the one before, past the steps              |
| A number and Enter               | To this slide                                               |
| Home, End                        | To the first, the last slide                                |
| O                                | All slides                                                  |
| B or `.`                         | The projector is black                                      |
| L, D, M                          | Laser pointer, pen, magnifier; again or Escape puts it away |
| Ctrl+Z, E                        | Takes back the last stroke, wipes the slide                 |
| S, P, R                          | Starts, pauses, resets the time                             |
| F                                | Full screen                                                 |

## Writing together

**"Share…"** adds single people to a document, by the user name they sign in with. They can write, or only read. Nobody is asked or told: they can open it at once and find it under "Shared with me".

**A team** has documents, folders and packages of its own; anyone can make one. Its documents belong to the team, not to whoever wrote them.

|                                                   | Admin | Can write | Can read |
| ------------------------------------------------- | ----- | --------- | -------- |
| Open the team's documents                         | ✓     | ✓         | ✓        |
| Write, make new ones, folders, bring in one's own | ✓     | ✓         |          |
| Share, delete, release, take out of the team      | ✓     |           |          |
| Add and remove people, rename or delete the team  | ✓     |           |          |

A team always has an admin, and can only be deleted when it has no documents left. Whoever is taken out can't open anything any more, at once; what they hadn't sent yet they can still save for themselves. Everyone who can sign in can see the names of the others who have.

## History

"History" in the ⋯ menu shows the earlier versions of a document to everybody who can **write** in it; readers see only the document as it is now. Edits belong to one version until nobody has written for ten minutes, or it has lasted an hour.

- **A version** shows its source with the changes marked and its pages. A version can get a name ("Handed in"); releases of a package are in the list by themselves.
- **"Bring this version back…"** and **"Bring this file back"** are edits like any other: what was there before stays in the history, and it can be undone.
- **How long:** for ever, or as many days as `HISTORY_DAYS` says. Then older versions without a name are removed every night, after the backup, and text that was deleted before that is gone for good; named versions and releases stay. Pictures stay as long as their document, and so do the names of those who wrote a version. (The backups of the last 14 nights still have everything.)
- Title and main file are always today's, and packages that aren't released are shown as they are now. What was written offline appears at the time it arrived.

## Git

A document can be kept in a repository of your own, as a backup or to work on it with other tools as well. Nothing happens by itself: commit, push and pull are three buttons. The Git button at the top is there once a document is connected, and has a dot while something isn't committed or pushed.

**Connecting** is for the owner, or an admin of the team. "Git…" in the ⋯ menu connects one document, whose files are then at the top of the repository. "Git for my documents…" in the ⋯ menu of the documents page (for a team while it is open) connects all of them, with a folder for each that is named after its title; new ones are in it by themselves. A document with a repository of its own stays out of that one.

1. **Make a repository**, best a private and empty one: at GitHub "New repository", without a README. One that has files already works too; the first pull brings both together.
2. **Paste its address** as it is in the browser, `https://github.com/you/thesis`, or as `git@server:path.git`. Wolframe makes a key that is only for this repository.
3. **Add the key there, with the right to write:**
   - GitHub: the repository's Settings → Deploy keys → Add deploy key, tick "Allow write access"
   - gitlab.com: Settings → Repository → Deploy keys, tick "Grant write permissions to this key"
   - Another server: as a deploy key, or in `authorized_keys` of the user that Git signs in as. Wolframe shows the server's fingerprint first; compare it with what its admin says (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` there)
4. **"Test the connection"**, then commit and push.

What to know about it:

- **Who may use it:** everybody who can write in the document, if it has a repository of its own. The one with all documents is only for their owner, or the team's admins. Readers see nothing of Git, because it holds old text.
- **Pulling** first shows what will change and merges what both sides have changed in different places. Where both have changed the same thing, you choose: Wolframe's, Git's or both. Until then nothing changes on either side. Uncommitted changes are no problem, and others can go on writing. The version before stays in the history as "Before pulling from Git".
- **Never overwritten:** if the repository has something newer, Wolframe asks for a pull first.
- **Your name in commits** can be changed in the ⋯ menu of the Git window. The address is made up until you enter one.
- **What isn't in it:** the history, people and teams of Wolframe, own packages the document imports, and files whose name starts with a dot. Files over 50 MB stay out as well. In the other direction those, links and submodules stay in the repository, untouched; if a file has become too large there, the document keeps the one it has.
- **A folder deleted in Git** doesn't delete the document. One made there doesn't become a document.
- **The key** lies on the server, not in its nightly backups of the database, and opens only this repository. Whoever administers the server could read it. "Disconnect…" deletes it there; remove it from the repository as well.

## Feedback

The button with the speech bubble at the top of every page sends a problem, an idea or anything else to the admins. It is only there if `ADMIN_GROUP` is set.

- **What is sent along** can be seen in the dialog, word for word: the page, time, version, browser and window; in a document its title, the open file and line, its state, the errors with the lines they are about, and the last technical errors in this tab. Nothing else of the text.
- **A copy of the document**, with the own packages it uses, goes along only if it is ticked, up to 50 MB. It is highly recommended: without it a problem often can't be found again. A picture can be pasted, dropped or chosen.
- **Admins** find it under "Feedback" in the ⋯ menu, where a red dot says that there is something new. They can tick it off, delete it, download the copy (written to the server's log), or take everything as text for an issue. Nothing leaves the server, and nobody gets a mail.
- **Picture and copy are deleted** 30 days after a message was ticked off; the backups of the 14 nights after that can still bring them back. The text stays until an admin deletes it. Ten messages an hour are taken from one person.

## The admin's archive

For when somebody has left: whoever is in the group `ADMIN_GROUP` has "All documents of everyone" in the ⋯ menu of the documents page. They see the title, owner and last edit of every document and can download its files as they are now, but not open or change it. Every download is written to the server's log.

The group comes from the header `Remote-Groups`, so **the proxy has to set it itself with every request**, as Authelia's snippet does. If it passed on what a browser sends, anybody could be admin.

## Own packages

A document with a [`typst.toml`](https://github.com/typst/packages/blob/main/docs/manifest.md) at its top is a package; "New" → "New package…" makes one with a small example in it. Others import it as `@<user>/<name>:<version>`, e.g. `@anna/sheet:1.0.0`. The part for the user is made from the user name of the document's owner, once and for good; what Typst can't read in it becomes a hyphen (`anna.b` → `anna-b`).

- **Until a version is released** it is the document as it is now: whoever can open the document can import it, and open documents follow its changes within seconds.
- **"Release…" freezes the version.** It never changes again and can't be deleted, not even with its document. All files of the document are in it. What you change afterwards needs a new number, which the dialog writes for you. Of your documents, only this one can release under the name from then on.
- **Where it can be used** is chosen in the same dialog and can be changed later, for all versions at once: in my documents, my teams' documents, chosen teams' documents, or all; for a team's package in its documents, its members' documents too, or all. The document that imports it counts, not who reads it. A version that a document uses already it keeps for good, also one it used before it was released, if its owner can open the package's document; the dialog names the documents that get no newer ones.
- **Whoever can write in a document** can import what may be used there, and so read that package's files.
- **In the trash** a package that isn't released still works where it is imported, with a warning, until it is gone for good after 30 days.
- **Templates**: the folder named under `[template]` is what "New" → "From a template…" copies.
- **Without Wolframe**: the ZIP of a document brings its packages along (`typst compile --package-path typst-packages main.typ`). A release can also be downloaded in the release dialog; unpack it into Typst's folder for local packages (`~/.local/share/typst/packages`, on a Mac `~/Library/Application Support/typst/packages`), and `@<user>/…` works in every document on that computer.

## Deployment

```sh
docker network create proxy                              # if Nginx Proxy Manager isn't on a shared network yet
mkdir -p data && sudo chown 1000:1000 data
echo "PROXY_SECRET=$(openssl rand -hex 32)" >> .env
echo "AUTHELIA_URL=https://auth.example.com" >> .env      # optional
docker compose up -d --build
```

The first build takes a while: it compiles Typst. The container listens on port 3000 and is only reachable on the `proxy` network.

A server with little memory (under about 4 GB free) may not manage that. `build/` has no native parts, so it can be made on another computer (`bun run core && bun run build`) and copied: the image is then only the last stage of the `Dockerfile` with `COPY build ./build`.

| Env               | Default         | Meaning                                                                        |
| ----------------- | --------------- | ------------------------------------------------------------------------------ |
| `PROXY_SECRET`    | – (required)    | Nginx Proxy Manager sends it as `X-Proxy-Secret`; every other request gets 401 |
| `AUTHELIA_URL`    | unset           | Authelia's address; "Sign out" leads to its `/logout`. Unset: no "Sign out"    |
| `COMMONPLACE_URL` | unset           | adds a link to Commonplace on the documents page                               |
| `API_TOKEN`       | unset           | lets Commonplace list and search documents, see below; unset: it can't         |
| `HISTORY_DAYS`    | unset           | versions without a name are removed after this many days; unset or `0`: never  |
| `ADMIN_GROUP`     | unset           | this group reads the feedback and can download all documents; unset: no button |
| `GIT_HOSTS`       | unset           | servers in the own network that repositories may be on, see below              |
| `DATA_DIR`        | `/data`         | database, files, packages, fonts, dictionaries, keys for Git, backups          |
| `PORT`            | `3000`          |                                                                                |
| `TZ`              | the container's | backups are made after 3 o'clock                                               |
| `DEV_USER`        | unset           | the user during development; ignored with `NODE_ENV=production`                |

### Nginx Proxy Manager + Authelia

1. In NPM add a proxy host `wolframe.example.com` → `wolframe`, port `3000`, with SSL and **HTTP/2 Support** switched on. Without HTTP/2 a browser opens only about six connections, every open document needs one of them, and with six tabs nothing is saved any more. Leave **Cache Assets** off: its rule for `.js`, `.png` and the like goes past Authelia.
2. Add the Authelia snippets from the [Authelia NPM guide](https://www.authelia.com/integration/proxies/nginx-proxy-manager/) and put this in the host's **Advanced** tab:

```nginx
client_max_body_size 128m;
include /snippets/authelia-location.conf;

location / {
    include /snippets/proxy.conf;
    include /snippets/authelia-authrequest.conf;   # sets Remote-User for the app
    proxy_set_header X-Proxy-Secret "<the PROXY_SECRET value>";
    proxy_pass $forward_scheme://$server:$port;
}

# changes from other tabs arrive here as they happen
location ~ ^/api/doc/[^/]+/events$ {
    include /snippets/proxy.conf;
    include /snippets/authelia-authrequest.conf;
    proxy_set_header X-Proxy-Secret "<the PROXY_SECRET value>";
    proxy_buffering off;
    proxy_pass $forward_scheme://$server:$port;
}
```

3. In Authelia's `access_control`, add a rule for the new host, for yourself:

```yaml
- domain: wolframe.example.com
  policy: two_factor
  subject: 'user:<you>'
```

**Before the first co-writer gets an account: limit every other rule in Authelia to yourself.** A rule without a `subject` lets in _every_ account, so a co-writer would also reach your mail in Commonplace and everything else behind this Authelia. Each of the other services needs:

```yaml
- domain: commonplace.example.com
  policy: two_factor
  subject: 'user:<you>'
```

and `default_policy: deny`. Only then add the co-writer to the rule for Wolframe: `subject: ['user:<you>', 'user:<co-writer>']`, or a group for all of them: `subject: ['user:<you>', 'group:wolframe']`.

These rules don't count for services that sign in **through Authelia with OpenID**: each of those clients needs an `authorization_policy` of its own that names who may.

### Documents in Commonplace

Commonplace's module "Typst" shows your documents beside your projects and finds them in its search. Both containers have to be on the same Docker network (`proxy`): Commonplace asks `http://wolframe:3000` directly, past Authelia.

```sh
echo "API_TOKEN=$(openssl rand -hex 32)" >> .env && docker compose up -d
```

In Commonplace set `WOLFRAME_TOKEN` to the same value; its README names the other variables. The token can only read, but it reads the titles, the text and the first pages of **everybody's** documents, so keep it like a password. A user is known here after opening Wolframe once.

### Git on the server

The image needs `git` and `openssh-client`; both are in the `Dockerfile`. The server has to reach port 22 of the servers that repositories are on.

Everybody who can sign in can type an address, so only public ones are allowed: otherwise they could knock at everything else in your network. For a server of your own there, name it: `GIT_HOSTS=git.home.example.com` or with a port, `GIT_HOSTS=10.0.0.5:2222`, several with commas.

### Data and backups

`data/` holds `wolframe.db`, `blobs/` (pictures, fonts, PDFs and what came with feedback, by content), `git/` (a copy of each connected repository and the key to it), `packages/` and `fonts/` (downloaded, can be deleted) and `backups/`: the database of the last 14 nights. These are on the same disk, so **back up the whole folder** to another machine. To restore, stop the container and put a file from `backups/` in the place of `wolframe.db` (owned by uid 1000), and delete `wolframe.db-wal` and `-shm`. Browsers that have newer text send it again when the document is opened, and pictures uploaded in the last 14 days come back with it. A document made after the backup is only in the browser it was written in: open its address there, and the editor offers to save it as a new one.

The server downloads packages from `packages.typst.org` and fonts from `cdn.jsdelivr.net`, each once.

## Development

```sh
nix develop                          # bun, Rust, wasm-bindgen, binaryen
bun install
bun run core                         # core/ → core/pkg; again after changes in core/
DEV_USER=me bun run dev              # http://localhost:5173, data in ./data
```

Checks:

```sh
(cd core && cargo test --release)
bun run check && bun run lint && bun run test
bun tests/browser/core.ts            # the compiler in Firefox and Chromium
bun tests/browser/editor.ts          # the editor, in the built app
bun tests/browser/tabs.ts            # tabs, quick open, the preview that follows the cursor
bun tests/browser/tools.ts           # tidying, fixes, colours, the table window
bun tests/browser/app.ts             # documents, files, top bar
bun tests/browser/history.ts         # earlier versions, going back, the admin's archive
bun tests/browser/together.ts        # several people at once: sharing, teams, cursors
bun tests/browser/feedback.ts        # feedback, the admins' list, help and tour
bun tests/browser/slides.ts          # presenting: both windows, notes, times
bun tests/browser/git.ts             # repositories, against an `sshd` of its own
bun bench/editor.ts firefox thesis   # how fast a page follows a letter (`together`: while somebody else writes, `hint`: with the parameters shown)
```

The browser tests need Playwright's browsers: `bunx playwright-core install firefox chromium`. `bun run build` opens a database, so give it a scratch `DATA_DIR`.

MIT license.
