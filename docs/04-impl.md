# Implementation

This document covers how the code is structured and which rules apply beyond individual files. Building blocks and decisions are in [03-arch.md](03-arch.md). The code map at the end shows where things live in the code; the comment at each place explains its details.

## Directory layout

```text
shared/          Schemas (zod), permissions, state of a weekend and calculation rules
  src/rules/     Calculation rules B1 to B11: voting, currency, split, settlement
  fixtures/      Test data, including the reference shortlist
server/
  src/core/      Sign-in, people, weekends, history, files, backup, sync, routes of the frame
  src/db/        Sole access to node:sqlite, migrations
  src/external/  External services with real implementation and fake: Wikimedia, Frankfurter
  src/modules/   One folder per module: dates, responses, destination, program, expenses, photos
  src/jobs/      Clock of the scheduled jobs; the modules bring the jobs themselves
  src/mcp/       MCP server, uses only the API
web/
  src/frame/     Frame: sign-in, navigation, overview, planning, weekends, manage
  src/modules/   Views, cut the same way as on the server
  src/sync/      Local state, queue, service worker
  src/design/    Tokens and components of the design system (Code conventions, Design)
  public/        Manifest and app icon (SVG, from which the PNG icons are made)
e2e/             Playwright: configuration, server start, UI tests
docker/          Dockerfile, build context list, compose.example.yml
.github/         Workflow that runs npm run check on GitHub
scripts/         Helper scripts for the repo and the pipeline
data/            Local data folder, not versioned
```

`shared`, `server` and `web` are npm workspaces. `shared` is included as TypeScript source without a build.

## Configuration

| File | Content | Versioned |
| --- | --- | --- |
| `package.json` | Workspaces and all commands from "Local development" | yes |
| `package-lock.json` | Single source of the dependencies ([06-cicd.md](06-cicd.md), Principles) | yes |
| `.node-version` | Node version for fnm, pipeline and image | yes |
| `tsconfig.base.json`, `*/tsconfig.json` | Shared compiler options, extended per workspace | yes |
| `eslint.config.js` | Lint rules, including the boundaries of the MCP server (F11.2) and between modules (N1) | yes |
| `.prettierrc.json`, `.prettierignore` | Format; Markdown is excluded because Prettier pads tables with spaces | yes |
| `web/vite.config.ts`, `server/vite.config.ts` | Build of the UI including the service worker, bundle of the server including migrations | yes |
| `web/tsconfig.sw.json` | Types of the service worker, with the WebWorker library instead of DOM | yes |
| `e2e/playwright.config.ts`, `e2e/tsconfig.json` | Browsers, formats and port of the Playwright tests: 3199, or `E2E_PORT` when two working copies test at the same time | yes |
| `.env` | Local environment variables as in [06-cicd.md](06-cicd.md), only if the defaults do not fit | no |

## Dependencies

What [03-arch.md](03-arch.md) names in the technical framework is approved. In addition:

| Package | Reason |
| --- | --- |
| `@fastify/static` | Official plugin for the built UI; a homemade solution would have to secure paths, caching and content types itself. |
| `typescript` 6.0 | Type checking; `typescript-eslint` does not support TypeScript 7 yet. |
| `eslint`, `@eslint/js`, `typescript-eslint`, `eslint-plugin-react-hooks` | Lint, above all the React hook rules, which neither types nor tests catch. |
| `prettier` | Format, so that diffs show only content. |
| `@vitejs/plugin-react`, `@types/node`, `@types/react`, `@types/react-dom` | Part of Vite and TypeScript with React. |
| `libheif-js` | Only the build with embedded WebAssembly (2 MB), loaded only for a HEIC photo that the browser cannot read itself. |
| `@playwright/test` | UI tests in Chromium and WebKit ([05-test.md](05-test.md), Kinds of evidence). |

- **exceljs** 4.4.0: `npm audit` reports vulnerabilities in packages for unpacking and searching files. The export does not need these parts, so the reports are accepted.
- **Workbox:** Only the two parts for caching and routing are included. The build computes the list of files for the cache itself, because the Workbox tool for this would bring its own bundler.

## Persistence

SQL lives directly in the modules; with about 25 tables, an ORM would add more layering than benefit. Migrations are numbered SQL files named `0001-<topic>.sql`.

- On startup, the server applies each migration not yet applied in its own transaction and records its name and checksum.
- An applied migration never changes again, not even a comment: if its checksum differs, the server does not start. A test pins the checksums of all released migrations.
- The server skips migrations that the code does not know, so that the previous version starts after a rollback. There are two exceptions. The move to v0.7.0 renames seven migrations to English names once, after which v0.6 no longer starts; if a checksum differs, the renaming is undone and the start stops. The move to v0.8.0 swaps the stored round kinds and drops the old rate column, after which v0.7.0 no longer runs correctly. Migration 0081 of v0.11.6 is no exception: it empties the German name of unknown devices and the German title of own images, v0.11.5 still runs and shows them empty, and the UI also recognizes the old German values.
- Migrations only add; a test rejects `DROP` and `RENAME`, except in the migration that drops the old rate column. A new module creates its own tables and changes no existing ones (N1).
- A new migration gets a number above the highest existing one, including that of an open branch. Gaps in between stay unused, because an empty database migrates in the order of the names and the test checks only that order.
- The backup clears the votes in its copy. If another table is added that does not belong in the backup, the backup must clear it as well.

## Code conventions

### Basic rules

- **TypeScript without compiling:** Node runs `.ts` directly and only strips the types. Only syntax that can be erased is therefore allowed: no `enum`, no parameter properties, no `namespace`. Relative imports carry the `.ts` extension; bundling happens only for the image.
- **Database:** Only a single module accesses `node:sqlite` (R2). The others write their own SQL and run it through its functions; only the database folder with the migrations may prepare statements itself. Lint rules check both.
- **Names:** Files in lowercase with hyphens, React components in PascalCase. CSS classes of the building blocks come from the design system with the prefix `ui-`; the app's own classes are English and without this prefix. `npm run check` reports German words in paths.
- **IDs** are generated everywhere by the same function from `shared`, on the server and on the device.
- **Design:** `web/src/design/` holds the tokens and building blocks of the design system; `styles.css` sets the amber accent from the UI draft.
- **Logs** are JSON lines on standard output, in English and without secrets or votes. The only link in them is the administrator's at the first start.
- **No `eval`:** The Content Security Policy forbids `eval`. The UI therefore turns off the compilation of the zod schemas before anything else; a library that needs `eval` fails the policy test.

### Modules

A module is one folder each on the server and in the UI and registers itself in one place. It uses the core, the database and `shared`, never another module (N1). On the server, registration knows these hooks:

| Hook | Purpose | Used by |
| --- | --- | --- |
| `state` | The module's part of the local state | Date, responses, program, expenses, photos |
| `mutations` | One function per kind of order; runs in the transaction that records the ID and knows both versions for conflicts (F10.5) | Date, responses, expenses |
| `afterMutation` | Work needing the network after the transaction; the route responds only afterwards | Expenses (missing rate) |
| `onDatesFixed`, `onDatesUnfixed` | Date fixed or unfixed, in its transaction | Responses |
| `onParticipantsChanged` | Participation or response changed | Destination finding |
| `progress` | Who is still missing in the module's step (F2.5) | Date, responses, destination finding |
| `beforeClose` | Condition for the archive | Expenses (F7.21) |
| `everyMinute` | Scheduled job | Destination finding, expenses |
| `fileReferences` | Files the module still needs; if a table with files is missing here, a test fails (N9) | Program, destination, expenses, photos |

- **Orders** are also registered by a module in two places: in `shared` the kind with its schema, in the UI the effect on the local state and the text describing a rejected order (F10.8).
- **Version:** Every change in the store raises the version of the weekend.
- **New part of the state:** It is missing on devices that loaded earlier; these therefore load the whole state once.
- **Destination finding** has neither a part of the state nor orders. Its view reloads as soon as the version of the weekend rises and locks all input while offline; browsing all destinations already loaded stays possible, because filters and details only read. The vote view stays mounted while all destinations are shown, so an unsaved ranking or choice survives.

### Permissions, routes and errors

- **Permissions** are defined in a single place. The store checks them on every access; routes check nothing themselves, and the UI uses them only to hide buttons.
- **Routes** describe body, path and responses with zod schemas; a response contains only the fields of its schema. Whether a route appears in `/api/docs`, works without sign-in, counts failed attempts or accepts only sessions is set in its configuration.
- **History:** An entry is created in the transaction of the change. If the request came with a key, the entry is marked "via AI" (F11.6).
- **Errors:** For `validation`, `reason` names the cause (`invalid`, `too_large`, `empty`, `not_a_photo`, `incomplete`, `wrong_content_type`, `wrong_preview`, `missing_size`, `not_an_image`, `not_a_document`, `not_a_participant`, `order`) and `field` names the field. A split that does not add up names `payers_exceed`, `no_payer`, `duplicate_person`, `shares_sum` or `share_minimum`, with the difference in `message` (F7.12). A conflict names its cause in `message`, such as "The weekend is closed", which the device translates (F10.8).
- **Large files** are streamed from the store (N10); only small ones such as destination images and receipts are read in full.

### MCP

- **Boundary:** The MCP server includes no code from the API or the store, only the call function that the app passes to it. A lint rule checks this for every path, except the tests of the MCP server (F11.2).
- **Tools** are kept in a list with a description, input from the schemas of `shared`, and a flag stating whether they only read. A test requires, for each writing tool, a call that is rejected with "read only".

### UI

- **Reading and saving:** A view reads only from the local state, including the effect of open orders. It saves through the queue; a form passes along the version it had when it was opened (F10.10). Whatever does not go through the queue, the view sends directly to the API and then reloads the state.
- **Pages:** Each page is a path. A list in `shared` names the pages for the server, the service worker and the views; the service worker includes it through its own entry point so that it does not load the whole package.
- **Dialogs:** A dialog with input is a form and submits on Enter, except from fields where Enter already does something else and from multiline ones. The shared form dialog provides the loading state and error line; a dialog without buttons of its own gets "Close".
- **Texts:** A component takes every text from the language files through the texts hook, code outside components through the texts function; a new text gets a key in the English and the German file of its area. Labels quoted in comments are the English ones.
- **After a release** (N11): The UI loads building blocks only through the shared loading function, so that a missing one triggers the notice "Reload app". Anyone uploading, including an own destination image, holds off the reload until they are done; the file field is empty again afterwards. The app detects typed text itself.

## Tests in the code

- **Unit and store:** `node --test` in `shared` and `server`. Each store test has its own database file in a throwaway folder. Test files are named `*.test.ts` and sit next to the code they test.
- **API:** Server tests build the app with its own database and call it without a network. App, sign-in and people come from a shared helper file next to the app, so that store tests do not load the web server.
- **MCP:** The test starts the app on a free port and talks to it with the SDK client, as an AI would.
- **Playwright:** Tests under `e2e/` as `*.spec.ts`. Beforehand, the built server bundle starts with an empty data folder, and the administrator signs in with the link from the log. Tests, server and browsers all count days in Swiss time, so that a run around midnight on a runner in UTC computes the same day as the browser.
- **Parallel:** All tests share this database. Each creates its own people and weekends and checks nothing that others change; tests change categories only if they are their own. Six workers run in parallel, WebKit on the phone, the slowest, first on two.
- **Service worker:** It runs in all tests. A test that turns off the network first waits until the service worker controls the page and additionally blocks the API. A test that alters responses blocks the service worker with `serviceWorkers: 'block'`, because Playwright intercepts requests through it only in Chromium.
- **UI:** A dedicated test measures views and dialogs in the phone formats of the UI draft (Design rules) and at 1280 × 800. With `UI_SHOTS=<folder>` it writes images for comparing before and after a change.

### Fakes of external services

Each external service has a real implementation and a fake without network. The tests use the fakes: the app built in a test takes them unless told otherwise, and the Playwright setup sets `EXTERNAL_SERVICES=fake`. Tests rely on three gaps in the fakes: Skopje has no image (F4.13), the Commons file `Fehlt.jpg` does not exist (F4.23), and only EUR, GBP and USD have a rate (F7.5).

## Local development

You need Node in the version from `.node-version` (via fnm). Docker is not needed; the pipeline builds the image.

| Command | Effect |
| --- | --- |
| `npm ci` | Dependencies from the lock file |
| `npm run dev` | Server with restart on changes on port 3000, UI with Vite on `http://localhost:5173`, `/api` forwarded there; the administrator link in the log leads to Vite. No service worker, which exists only in the build |
| `npm run build`, then `npm start` | Built UI and server bundle as in the image, `http://localhost:3000` |
| `npm run check` | Format, lint, types and tests, the same as the pipeline; before every push |
| `npm run format` | Apply format |
| `npm run test:e2e` | Build, then the Playwright tests in Chromium on phone and desktop and in WebKit on phone, with `CI` also on desktop; load the browsers once with `npx playwright install chromium webkit`. Single tests with `npm run test:e2e -- -g <name>` |
| `README_SHOTS=1 npm run test:e2e -- readme.spec.ts --project chromium-phone` | Recreate the README screenshots in `docs/images/`; runs only with this variable |
| `node scripts/icons.mjs` | Recompute the PNG icons of the manifest from `web/public/favicon.svg` after a change to the app icon |
| `node scripts/check-docs.mjs --base <ref>` | Check the docs: every ID of the spec in the name of a test, links, paragraph length and word count; with `--base` also that no ID or link target is lost and the docs have no more words than at that state |

The data lives locally under `data/`; deleting the folder resets the app.

## Code map

| What | Where |
| --- | --- |
| Permissions | `RIGHTS` and `SESSION_ONLY` (actions a key never performs) in `shared/src/access.ts`; checked with `authorize` in `server/src/core/weekends.ts`, hidden with `can` |
| Access to SQLite | `server/src/db/database.ts`; lint rules `sqliteOnlyInDb` and `sqlOnlyInDb` in `eslint.config.js` |
| Migrations | `server/src/db/migrations/`, recorded in the table `schema_migration` |
| Backup | `writeBackup` in `server/src/core/backup.ts` |
| Registration of a module | `modules/index.ts` in `server/src/` and `web/src/` |
| Kinds of orders | `mutationSchema` and `weekendModulesSchema` in `shared/src/sync.ts`; effect and text per kind in `localEffects` and `orderTexts` (`web/src/modules/index.ts`) |
| Version of a weekend | `bumpVersion` |
| Participation changed | `participantsChanged` in `server/src/core/weekends.ts` |
| Configuration of a route | `config.summary`, `config.public`, `config.signIn`, `config.session`; context with `contextOf` in `server/src/core/http.ts` |
| Route helpers | `weekendParams`, `acceptRaw`, `sendFile` in `server/src/core/http.ts`; `assertOpen`, `versionOf` and `participationOf` in `server/src/core/weekends.ts` |
| Environment and context | `Env` and `Context` in `server/src/core/context.ts` |
| Error codes, causes the UI words itself | `server/src/core/errors.ts`; `shared/src/refusals.ts`, used by server and UI |
| History | `recordHistory` in `server/src/core/history.ts` |
| Large and small files | `files.locate` and `files.read` in `server/src/core/files.ts` |
| MCP | Tools in `TOOLS` (`server/src/mcp/tools.ts`), call function `ApiCall`, lint rule `hangover/mcp-boundary` |
| Boundary between modules | lint rule `hangover/module-boundary` in `eslint.config.js` |
| Deleting expired sessions and codes | `expiredAccessJob` in `server/src/core/auth.ts` |
| Local state | `useShell` in `web/src/frame/shell.ts`: `detail`, `modules`, `pending`, `save`, `refresh`; sync in `web/src/sync/sync.ts` |
| Paths that are not pages | `NOT_A_PAGE` in `shared/src/pages.ts`, entry point `@hangover/shared/pages` |
| Dialogs and building blocks | `web/src/ui.tsx`, including `Dialog`, `FormDialog`, `CommitField`, `FileButton` |
| Shortlist format | `shared/src/shortlist.ts` |
| Money, date and time | `shared/src/money.ts`, `shared/src/dates.ts`; display on the web in `web/src/format.ts` |
| Settlement payment ID | `settlementPaymentId` in `shared/src/expense.ts` |
| Images | Detect the type with `sniffImageType` in `shared/src/images.ts`, scale down with `scaleImage` in `web/src/image.ts` |
| Reload after a release | `loadPart` and `holdReload` in `web/src/sync/release.ts` |
| No `eval` | `web/src/no-eval.ts`, first import of `main.tsx` |
| Accent color, bottom system inset | `web/src/styles.css`; the design system pads only the menu bar |
| Colors of the system bars | `THEME_COLOR` in `web/src/theme.ts`, `web/public/manifest.webmanifest` (N7) |
| IDs | `uuidv7` in `shared/src/uuid.ts` |
| Test helpers | `server/src/db/test-db.ts`, `server/src/core/test-support.ts`, `server/src/test-app.ts` for API tests, `server/src/modules/destination/testing.ts`; in Playwright `e2e/support.ts`, including `controlled` and `connected` for the service worker |
| Fakes | `server/src/external/`, selection in `main.ts` |
| UI measurement | `e2e/layout.spec.ts` |
| Screenshots of the README | `e2e/readme.spec.ts`, images in `docs/images/` |
| German words in paths | `scripts/check-names.mjs` |
| Language files | `web/src/i18n/<area>.en.ts` and `.de.ts`, hook `useT` and function `texts` in `web/src/i18n/index.tsx`; shared texts in `shared/src/texts.*.ts`, texts of the export in `server/src/modules/expenses/export.en.ts` and `.de.ts`; language helpers in `shared/src/i18n.ts` |
| UI text outside the language files | `scripts/check-texts.mjs`, part of `npm run check` |
