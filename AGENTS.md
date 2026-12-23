# hangover

This file governs how work on the repo is done, for people and AI agents alike. What the project is about is described in [README.md](README.md), the domain rules under [docs/](docs/00-index.md), the way to contribute in [CONTRIBUTING.md](CONTRIBUTING.md).

## Development plan

[docs/01-devplan.md](docs/01-devplan.md) must be read before any work on the project and is binding. It defines approach, working on the code, documentation rules and languages, commits, versions and risks.

## Order of every change

1. **Docs first:** Before the first line of code, update the requirements (`02-spec.md`), the architecture (`03-arch.md`) and the evidence (`05-test.md`). This also applies to small extensions and bug fixes that change behavior.
2. **Code:** Only then implement.
3. **Reconcile at the end:** Check that the code matches the docs (every affected ID implemented, nothing beyond). If something differs, either the docs are changed deliberately or the code is corrected, never silently. Then bring the implementation (`04-impl.md`), operations (`06-cicd.md`), glossary (`00-index.md`) and README up to date.

A code change without prior updates to spec, architecture and tests counts as wrongly started, one without reconciliation as unfinished.

## Tools

**Check by effort:** While working, run only fast checks and the tests that concern what was changed (`node --test` on the affected files, Playwright targeted with `-g`), as often as needed. `npm run check` (format, lint, types, tests) runs before every push and on every pull request. All browser tests run once per change, in this order: implement and `npm run check`, then one browser test per changed area with `-g`, then the review with its findings worked in, then the single full run with `--max-failures=10`; after that only the affected tests again. Never start the full run while a review is still open. All commands are in [docs/04-impl.md](docs/04-impl.md) under "Local development", the rules in the code under "Code conventions".

- **TypeScript without a build:** Node runs `.ts` directly. Only erasable syntax (no `enum`, no parameter properties), relative imports with the `.ts` extension.
- **Lint boundaries:** `node:sqlite` only in `server/src/db/database.ts`, prepared SQL statements only in `server/src/db/`, `server/src/mcp/` without code from the API and the store.
- **Migrations:** Only additive, apart from the exceptions in [docs/04-impl.md](docs/04-impl.md) under "Persistence"; never change a file that has been released, otherwise the server does not start.
- **Format:** `npm run format`; Markdown is excluded because Prettier pads tables.
- **Image:** Try the image with `docker/compose.example.yml` ([docs/06-cicd.md](docs/06-cicd.md), Own installation), then remove container, image and test data.
