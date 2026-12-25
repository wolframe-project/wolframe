# Round 4: writing together, teams, and who may use a package

## Context

Rounds 1–3 run at wolframe.cc-web.cloud for one person. After this round several people write in one document at the same time, teams own documents together, and each package says where it may be used. Until now every release was open to everyone signed in.

Spec: `docs/superpowers/specs/2026-12-23-wolframe-design.md` ("Access", "Packages", round 4), extended by this plan.

**Decided by Markus**
- One document can be shared with single people; teams have several documents.
- Own packages can be used: everywhere · only in my documents · in chosen teams · in all my teams. "In a team" means in the team's documents.
- Team packages: everywhere · by the team's members · only in the team's documents.
- Each team member is admin, writer or reader.
- After restricting a package or leaving a team, documents that already use a release keep that version.
- History and the admin's archive page move to round 5.

**Already there:** table `members` with `write`/`read`, `access()`/`need()` with three roles, live edits over server-sent events, the read-only editor, "Keep my changes…" after losing access, `y-protocols` for cursors.

## How it works

**Who owns a document.** `documents.owner` is a user's name or `team:<id>`. Folders, namespaces and packages already hang on the owner, so a team gets its own (`@physics/sheet`) without a second mechanism. `userOf()` refuses sign-in names that start with `team:`.

| | open | write, create | share, trash, restore, move, release, set reach | manage people, rename or delete the team |
|---|---|---|---|---|
| owner of an own document | ✓ | ✓ | ✓ | – |
| shared: can write / can read | ✓ | write only | – | – |
| team admin | ✓ | ✓ | ✓ | ✓ |
| team writer / reader | ✓ | writer only | – | – |

- A team document can also be shared with single people outside. Whoever has two roles gets the higher one.
- Anyone can create a team and becomes its admin. The last admin can't leave or be lowered. A team can be deleted only when it has no documents, trash included; its namespace and releases stay.
- People are added by their Authelia name, at once and without an invitation. Names seen before are suggested, so everyone signed in can see who else uses Wolframe. An unknown name can be added and is marked "hasn't signed in yet".

**Who may use a package.** The importing **document** counts, not the reader: a shared document compiles for everyone who can open it.

| Reach | Usable in |
|---|---|
| `own` | documents with the same owner as the package (always included) |
| `teams` | also documents of the listed teams, while the package's owner is in them |
| `all-teams` | also documents of every team its owner is in |
| `members` (team packages) | also own documents of the team's members |
| `public` | every document |

- Reach is set per package, not per version, in the release dialog. The first release starts at the narrowest, `own`. Existing releases become `public`, as they are today.
- When a document gets a release, that is written down in `uses`, and it keeps that version for good. A copy is a new document and follows the current reach.
- **Consequence:** whoever can write in a document can import what its owner may use there, and so read that package's source. Readers only get what the document already uses.
- Unreleased versions stay as they are: only for people who can open the package's document. The sharing dialog warns about them.

## Rules for this round

- Screens go into a design artifact first and wait for Markus's OK. Tasks 1–5 have no screens and are built meanwhile.
- `access()` stays the only place for roles, `own.ts` for packages. No access and not there give the same 404.
- `updates` stays append-only; nothing is deleted from `namespaces`; cursors are never stored.
- Tests first; Firefox, then Chromium; scratch `DATA_DIR`; `MIGRATIONS.md`. Commits on `next`, nothing pushed without being asked.

## Tasks

**0. Plan and design.** Save this plan as `docs/superpowers/plans/2026-12-25-round-4-together.md` and bring the spec up to date. Artifact "Wolframe: writing together", light and dark:
- top bar with "Share…" and who is here; cursors with names in the text
- sharing dialog: people and roles, suggestions, unknown name, warning about unreleased packages, the view of someone who may not share
- documents page: how own documents, "Shared with me" and teams are reached (two variants to choose from); a team's documents and folders; the empty team
- "New team…" with the name for its packages; team dialog with people and roles, leaving, deleting
- moving a document into or out of a team
- release dialog with "Who can use it", for own and team packages; changing it later
- tile marks for shared; read-only document; "removed while writing"; menu entries a role doesn't have

**1. Roles and teams** (`server/access.ts`, `db.ts`, `docs.ts`, new `server/teams.ts`)
- Tables `teams (id, name, created)` and `team_members (team, user, role: admin|write|read)`.
- `access()` and the list query `REACHABLE` take the highest role of owner, `members` and team; a team admin counts as `owner`. A test compares both for every combination, so list and access can't disagree.
- `namespaceOf()` for a team: from the name chosen at creation, never changed when the team is renamed.
- Routes `api/team`, `api/team/[id]`, `api/team/[id]/member/[user]`, `api/users`.
- Folders and placement of team documents belong to the team; writers and admins change them.
- New documents, copies, imports and templates take an owner: me, or a team I can write in.

**2. Sharing and moving**
- `api/doc/[id]/member/[user]` (PUT, DELETE) and the list of people. Anyone can remove themself.
- `api/doc/[id]/owner`: into a team I can write in, or as a team admin to my own documents. A package that was released is refused, because its name would change; the message offers a copy.
- After any change of roles, open streams of the people concerned are checked at once instead of up to 30 seconds later.

**3. Live** (`server/events.ts`, `sync.ts`, `editor/index.ts`)
- Cursors: `POST api/doc/[id]/here`, throttled, sent on through the event stream. The server adds the name, so nobody can write under another's. Gone when the stream ends.
- `yCollab` gets the awareness object it is given as `null` today. Undo stays per person.
- Title, main file and role changes arrive in open documents without a reload.
- `sync.ts` takes a refused document with role `owner` for one the server lost, and offers to put it back. With teams that is wrong for a removed admin: `state` also says whether the document is the user's own, and only then this applies.

**4. Reach of packages** (`server/own.ts`, `packages/[ns]/[file]`, `core/worker.ts`)
- `packages` gets `reach`, table `package_teams (name, team)`, table `uses (doc, name, version)`; `purge()` also clears `uses`.
- Package addresses get `?doc=<id>`, added in the worker's `wolframeFetch` and in `packageFiles()`. The server checks that the user can open that document, then the reach. Without `doc` (CLI download) it counts as one of the user's own documents, or they can open the package's document.
- A writer's request writes into `uses`; a reader's is answered only from `uses`, unless they may use the package in their own documents as well.
- `api/packages/own` answers for a document or an owner, so completion and templates offer only what works there.
- The ZIP of a document and `fromTemplate()` follow the same rule.
- `api/doc/[id]/release` takes the reach; `PATCH api/doc/[id]/package` changes it later. The dialog warns when a package imports another one with a narrower reach.

**5. Warnings for sharing.** `api/doc/[id]/package-use`: unreleased own packages a document imports, also indirectly, using the search in `bundle.ts`.

**6. Screens after the OK.** `Share.svelte`, `Team.svelte`, `DocList`, `MoveTo`, `TopBar`, `Release`, `Settings`; every menu shows only what the role allows.

**7. Finish**
- README, MIGRATIONS, CLAUDE.md, spec; `docs/design-round-4.md` with the approved version.
- All suites, both browsers; one fresh reviewer agent for the whole branch, as in rounds 1–3; one fix pass.
- Then ask before pushing and deploying. The deploy makes a copy of the server's database first.

**8. Before the first other person gets an account** (server, each change only after Markus's OK)
- Look through Authelia's rules and list every site a new account could reach. This includes sites without Authelia's check (npm, ldap, oc, wopi, collabora, penpot and others) and OpenID sign-ins.
- Propose a rule that lets co-writers reach only Wolframe. Markus creates the accounts.

## Review focus

1. A person is removed, lowered to reader, or their team role changes while they type, or while they are offline: nothing is lost, nothing more gets in, and it takes effect at once.
2. A removed team admin's browser doesn't bring the document back.
3. A stranger, a reader or a former member tries to get a package by guessing its name, with somebody else's document in the address, or without one.
4. A package is restricted, its owner leaves the team, or the document moves: documents that use it still compile, also in another person's browser.
5. The last admin leaves in two tabs at the same moment; a team and a user want the same namespace.

## Verification

- `bun test`: every route against owner, writer, reader, team admin, team writer, team reader, former member and stranger; every reach against every kind of document; upgrade of a database from round 3.
- Browser, both, with two and three people signed in under different names: write in the same paragraph; see names and cursors; undo only one's own; remove one while typing; create a team, add a document, release a package for it, restrict it, and compile again.
- Commonplace's list and search show shared and team documents, and nothing else.
- Typing speed again (`bench/editor.ts`), alone and with a second person writing: alone no slower than the 75 ms measured last.

## Not in this round

History and going back, the admin's archive page, comments, public links, invitations by mail, groups from Authelia, deleting releases, different reach per version.
