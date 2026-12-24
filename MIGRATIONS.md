# Migrations

Newest first. Each entry says what changed, whether existing data keeps working, and what to do when upgrading.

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
