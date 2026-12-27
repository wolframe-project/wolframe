# Migrations

Newest first. Each entry says what changed, whether existing data keeps working, and what to do when upgrading.

## 2026-12-27: Git

**Only if you build the image yourself, without the repository's `Dockerfile`:** add `git` and `openssh-client` to it. Without them everything else works, and connecting says that Git isn't installed. The database is extended at the first start.

- New tables `repos` (what is connected, and the last commit on both sides), `repo_points` (what was in the last commits of each document) and `git_people` (names in commits).
- New folder `DATA_DIR/git`: for each connection a copy of the repository and its private key, readable only for the server. After restoring a database without this folder, Wolframe makes a new key, which has to be added to the repository again ("Show the key…"), and the first pull compares both sides afresh. Commits that weren't pushed are gone then; the documents aren't.
- New environment variable `GIT_HOSTS`: servers in the own network that may be used. Without it only public ones.
- **Going back to an older version** works. It doesn't remove the key of a document that is deleted for good or of a deleted team; the next newer version does so at night.

## 2026-12-27: Round 9, slides

**No action needed.** The database is extended at the first start. An older version of Wolframe still runs with it.

- New table `runs`: how long somebody took for each slide of a talk (`data`, JSON: title and seconds). The last 50 of each user and document; deleted with the document.

## 2026-12-27: Feedback

**No action needed.** The database is extended at the first start. The button is only there if `ADMIN_GROUP` is set. The proxy has to let 61 MB through (`client_max_body_size`; the README's 128m is enough).

- New table `feedback`: what people sent, with what the browser said about itself (`context`, JSON). `picture` and `copy` are blobs; they become null 30 days after `done`.
- **Going back to an older version** works, but its clean-up at night deletes the pictures and copies, because it doesn't know that they are used. Everything else stays.

## 2026-12-26: Round 7, long documents

**No action needed.** The database stays as it is. An older version of Wolframe still opens every document; it only ignores the words.

- A document's `Y.Doc` has a second map, `words`: words that are spelt right in this document, each with `true`. Made when the first one is added, copied with the document, not in its ZIP.
- The server gets the dictionaries from `cdn.jsdelivr.net`, like the fonts (once, kept in `DATA_DIR/dictionaries`), and now also asks `api.crossref.org` for sources. Without a way there, spelling and "Find a source…" don't work, everything else does.

## 2026-12-25: Round 5, history

**No action needed.** The database is extended at the first start. An older version of Wolframe still runs with it. The history also covers what was written before. `GET /api/doc/<id>/events` gives readers only the edits of the last minute.

- New table `marks`: names of versions, and which edits went back to an earlier one.
- New column `updates.people`: who wrote the edits that were merged into one, only used with `HISTORY_DAYS`.
- New environment variable `HISTORY_DAYS`: versions without a name are removed for good after this many days. Without it all of them are kept, as before.
- New environment variable `ADMIN_GROUP`: whoever is in this group can list all documents and download them. Without it nobody can. The proxy has to set `Remote-Groups` itself with every request, or anybody could claim to be in it.

## 2026-12-25: Round 4, writing together

**No action needed.** The database is extended at the first start, which reads every document once if there are releases. Going back to an older version works, but documents of teams can't be opened there, and every release is for everybody again.

- New tables `teams` and `team_members`. `documents.owner`, `folders.user`, `placed.user` and `namespaces.user` can now be a team, as `team:<id>`. User names that start with `team:` can't sign in.
- `packages.reach` and the new table `package_teams`: where the releases of a package may be used. What was released before stays usable for everybody, new packages start with their owner's documents only.
- New table `uses`: which releases a document has used, and keeps. Filled once for existing documents (`PRAGMA user_version` is 3 afterwards).
- A shared document lies in folders of its owner only. Until now everybody could put it into their own; for them it is under "Shared with me" now.

## 2026-12-24: Own packages carry their owner's name

**Only if you already use own packages:** change `@wolframe/<name>` to `@<user>/<name>` in the documents that import them, and release them again. Releases made before this can't be imported any more. An older version of Wolframe can't find packages released from now on.

- New table `namespaces`: which user the `markus` in `@markus/sheet:1.0.0` is. Filled as needed (`PRAGMA user_version` is 2 afterwards). Never delete from it: imports would lead to somebody else's packages.
- `packages.name` and `releases.name` have the namespace in them: `markus/sheet`.

## 2026-12-24: Round 3, own packages

**No action needed.** The database is extended at the first start. An older version of Wolframe still runs with it, but doesn't notice when a package changes; after going forward again, open and edit such a document once.

- New table `manifests`: what `typst.toml` says in each document that has one. Filled once for existing documents (`PRAGMA user_version` is 1 afterwards), then with every change.
- `releases` has four new columns: `doc` and `seq` (what it was made from), `data` (its manifest as JSON), `digest` (a hash of its files).
- A document with a `typst.toml` at its top is a package from now on, also an imported one.

## 2026-12-24: Lists for Commonplace

**No action needed.** Nothing stored changed.

- New, read-only: `GET /api/list`, `GET /api/search` and `GET /api/picture`, only with `Authorization: Bearer <API_TOKEN>`. Without the variable `API_TOKEN` they answer 404.

## 2026-12-24: Round 1

The first version with data of its own. Nothing is taken over from the Wolframe of 2025 (branch `dev`): its documents come in as ZIPs.
