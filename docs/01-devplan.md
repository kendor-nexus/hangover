# Development plan

The plan sets out the approach and the working rules. The requirements are in [02-spec.md](02-spec.md), the architecture in [03-arch.md](03-arch.md), and the document history in the Git repo.

## Approach

**Docs first, then code:** Implementation starts once the requirements with the UI draft, the technical framework and the architecture are in place. This applies to every single change: the spec, the architecture and the evidence are updated before the code, and at the end the code is checked against the docs; a deviation is resolved deliberately in the docs or in the code, never silently.

**Spec-driven:** No feature without a requirement ID in [02-spec.md](02-spec.md) and the corresponding evidence in [05-test.md](05-test.md). If a requirement turns out to be wrong during implementation, the spec is changed rather than worked around in the code.

**Test-driven where it pays off:** Domain logic that can silently produce wrong but plausible results, such as calculations, parsers and rules, first gets a failing unit test. Whatever is noticed immediately on first use is not tested separately.

## Working on the code

### Built-in means first

Before implementing anything yourself, check whether the framework, the standard library or a library already in use provides the feature. Research in this order:

1. Official documentation
2. Examples from the project or the vendor
3. Type definitions of the installed version
4. Source code – only if the docs and types leave gaps

New dependencies only after asking. If it is unclear whether to use built-in means or build it yourself, ask before starting.

### Check side effects

Before finishing any code change, cross-check:

| Aspect | Question |
| --- | --- |
| Secrets | Does no credential end up in a versioned file, a log or an API response? |
| Requirements | Does the code match the IDs previously updated in the spec and the evidence, without deviation and without additions? |
| Database | Is the migration strictly additive ([06-cicd.md](06-cicd.md), Principles)? |
| Operations | Is an environment variable added – then add it to [06-cicd.md](06-cicd.md) |
| Sync | Does an order from the queue take effect only once, even after a retry (F10.3)? |
| Anonymity | Does no individual vote end up in an API response, log, history or backup (F4.8)? |

## Documentation rules

### Languages

| Area | Language |
| --- | --- |
| Markdown documentation (`docs/`, README) | English, idiomatic (American spelling) |
| UI texts | English and German (Switzerland), only in the language files ([03-arch.md](03-arch.md), Languages) |
| Code, identifiers, comments, log output, API fields | English |
| Directory and file names | English, also under `docs/` |
| Commit messages | English |

German (Switzerland) means real umlauts and no ß. Technical terms in the docs use the same English words as the code, for example Zusagen becomes responses, and the docs name UI labels only in English. Error messages from external services keep their original wording.

### Form

Diagrams are Mermaid code blocks, tables have no padding, and headings are not numbered; a reference names the file and the chapter.

### Requirements

Each requirement states one testable behavior; it may take several sentences where cases and limits belong to the same behavior. In addition:

- The subject of every requirement is "The app".
- The IDs are listed in [02-spec.md](02-spec.md) under "Numbering".
- Design values such as dimensions, colors and orderings are in the UI draft, not in the requirement.
- Milestones are not in the spec; technical details such as tables, registers, keys and data types are only in [03-arch.md](03-arch.md).

### Structure and glossary

Each level of abstraction has exactly one file; the list of documents and the only supplement are in [00-index.md](00-index.md). New content goes into the matching existing file. The glossary is only there, in alphabetical order, and includes only project-specific terms or terms that need explaining; after changes under `docs/`, check whether such a term has been added.

## Commits

Format according to [Conventional Commits](https://www.conventionalcommits.org/): `<type>(<scope>): <description>`, entirely in English.

| Field | Values |
| --- | --- |
| Type | `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert` |
| Scope | `docs`, `setup`, `sessions`, `shared`, `server`, `web`, `ci`, `docker` and the names of the modules |

- Imperative mood, no period at the end, first line under 72 characters. It doubles as the release text and must be understandable on its own.
- Breaking change: `!` after the type or scope, plus `BREAKING CHANGE:` in the body
- Issue reference `(#nr)` at the end of the first line; to close the issue automatically, also `Closes #nr` in the body
- One commit per logical change; for multi-step work, commit after each completed step
- No fabricated history: every commit reflects the real state of the work

## Versions

- Semantic versioning. Before `v1.0.0`: minor for new features, patch for fixes.
- The Git tag `vX.Y.Z` is the only source of the version; the code permanently contains `0.0.0-dev`. The tag carries the `v`, the variable `APP_VERSION` does not.
- A release is triggered deliberately by setting the tag.

## Ideas for later

Not planned, but recorded so that the architecture does not rule them out. Once an idea becomes concrete, its requirements are written first in [02-spec.md](02-spec.md).

- Assigning tasks and things to bring, optionally with a personal packing list
- Carpools
- Polls, for example on activities
- Games with an all-time leaderboard
- Weather at the location
- Setting the constraints in the app and having an AI create the shortlist there
- Boarding passes as a wallet file (`.pkpass`) for Apple and Samsung Wallet
- Reading receipts with AI

## Risks

- **R1** Nobody in the group has an iPhone, so the requirements for Apple devices (N5, N7, F6.10) remain untested there. *Handling:* Standard approaches without special solutions, testing with the WebKit build of Playwright, and a test on a device as soon as someone has one.
- **R2** `node:sqlite` is a release candidate in Node 26. *Handling:* Access only in one module ([03-arch.md](03-arch.md), Technical framework).
