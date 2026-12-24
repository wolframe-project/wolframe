# Migrations

Newest first. Each entry says what changed, whether existing data keeps working, and what to do when upgrading.

## 2026-12-24: Lists for Commonplace

**No action needed.** Nothing stored changed.

- New, read-only: `GET /api/list`, `GET /api/search` and `GET /api/picture`, only with `Authorization: Bearer <API_TOKEN>`. Without the variable `API_TOKEN` they answer 404.

## 2026-12-24: Round 1

The first version with data of its own. Nothing is taken over from the Wolframe of 2025 (branch `dev`): its documents come in as ZIPs.
