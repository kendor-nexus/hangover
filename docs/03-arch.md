# Architecture

This document describes the building blocks, interfaces and key decisions of the app. What it does is described in [02-spec.md](02-spec.md), how the code is structured in [04-impl.md](04-impl.md), operations in [06-cicd.md](06-cicd.md).

## Overview

The app is a single container with one process, one port and one data folder. It runs the UI, the API, the MCP server, the database and the scheduled jobs.

```mermaid
flowchart LR
    H[Phone or desktop<br>with local state] --> N[Reverse proxy]
    K[AI] --> N
    N --> C
    subgraph C[Container hangover]
        W[UI] ~~~ API
        M[MCP server] --> API
        T[Scheduled jobs] --> API
        API --> D[(Data folder:<br>SQLite and files)]
    end
    API --> F[Wikimedia, exchange rate service]
```

Four constraints shape the design:

- **Modules:** Each module brings its own tables, endpoints and views and depends only on the weekend and the people. This way a new module can be added without rebuilding existing ones (N1).
- **Entry while offline:** The UI always reads from a copy on the device. Entries wait there until the device is back online (F10).
- **One API for everyone:** The UI, the AI and the MCP server use the same API. Permissions and validation therefore exist only once in the code (F11).
- **Little memory:** At times only 640 MB of RAM are free on the server. Compute-heavy work such as thumbnails is therefore done by the device.

## Technical framework

Once decided, the framework is not debated again.

| Area | Choice | Reason |
| --- | --- | --- |
| Language | TypeScript on Node.js 26 | The calculation rules (B1 to B11) run unchanged on server and device. |
| Database | SQLite via the built-in `node:sqlite` | Runs in the same process, needs no password, the backup is a file. |
| Server | Fastify | Validates input against schemas, serves files, accepts uploads. |
| Schemas | zod in `shared` | One schema per entity for form, API, API description and MCP. |
| UI | React with Vite, components of the shared design system as a copy in `web/src/design/` | The UI draft is based on these components; the copy builds without a private package registry. |
| Local state | IndexedDB via `idb`, service worker with Workbox | Standard in all browsers from N5. |
| Viewing documents | `pdfjs-dist` in the browser | Shows boarding passes even offline (F6.8). |
| HEIC | `libheif-js` as WebAssembly | Otherwise Chrome and Firefox do not display iPhone photos (F8.4). |
| Export | `pdfmake` and `exceljs` on the server | This way the settlement is also available through the API (F7.17). |
| MCP | `@modelcontextprotocol/sdk` | Official package of the standard. |
| Languages | Own language files with `Intl` | Two languages need no library, and TypeScript reports every missing text. |

`node:sqlite` is still a release candidate in Node 26; access to it is therefore confined to a single module (R2). The expenses module is built in-house because no free template supports several payers and entry while offline.

## Components

| Building block | Task |
| --- | --- |
| `shared` | Schemas, permissions and calculation rules, the same for browser and server |
| UI | Views, local state, queue, service worker, thumbnails |
| API | The only path to the data: sign-in, permissions, validation |
| Core | People, weekends, history and sync; calls the modules |
| Modules | Date, responses, destination, program, expenses, photos |
| Store | Access to SQLite and the files |
| Scheduled jobs | Run every minute in the same process |
| MCP server | Translates tools into API calls and includes no other code (F11.2) |

A module knows no other module (N1). It registers with the core for events such as "date fixed" or "response changed", and the core calls it in the same transaction. Likewise, each module registers its part of the local state, its scheduled jobs and the files it needs. How a module registers is described in [04-impl.md](04-impl.md), Code conventions.

The permissions are a single table in `shared`. The store checks them on every access; the UI uses them only to hide buttons.

## Data model

The tables follow the [data catalog](02-spec.md#data-catalog). These principles apply in addition:

- **IDs** are version 7 UUIDs and are also created on the device, so that an entry made offline already has its final ID (F10.3).
- **Money** is stored as an integer in the smallest unit of the expense's currency. `shared` converts to francs only when reading, so a rate that becomes known or changes later takes effect without rewriting (F7.7, F10.6). Rates are integers in billionths so that they stay exact (B7).
- **Times** are stored in UTC. Program items also carry the time zone of their location, because their day is in local time (F6.2).
- **The version of a weekend** increases with every change to it and drives the sync.
- **The state of a weekend** is not stored but derived from the data and today's date.
- **The history** is written in the same transaction as the change; triggers prevent any entry from being changed or deleted (D7).
- **Secrets** such as invitation links, sessions and keys are stored in the database only as a hash.
- **Files** are stored under their hash in the data folder, and the tables reference them by foreign key. A scheduled job deletes what no module needs anymore (N9).
- **Migrations** only add, so that a rollback to the previous version stays safe; the exceptions are listed in [04-impl.md](04-impl.md), Persistence.
- **Stored values carry no language:** A device without a name and an own image without a title are stored empty, and the UI names them in its language.

## Sync

The UI always works with the local state, a copy of the weekends on the device. An entry waits there as an order until the device is back online; the device then fetches the new state from the server.

```mermaid
sequenceDiagram
    participant O as UI
    participant L as Local state
    participant A as API
    O->>L: Save entry, queue order
    L-->>O: Visible at once, marked "not yet transferred"
    Note over O,A: Connection returns
    O->>A: Send orders one by one
    A->>A: Order ID already processed? Then only confirm
    A-->>O: Confirmed, new version of the weekend
    O->>A: Request state since version n
    A-->>L: Whole state, or only the version if nothing changed
```

- **Whole state instead of single changes:** A weekend has a few hundred rows. Loading all of it every time is simpler and more robust than a sync library. The state holds only what the person may read.
- **Orders take effect once:** The server records the ID of every order in the same transaction as the change and merely confirms a repeat (F10.3).
- **Order of the queue:** The device numbers its orders itself and sends them in this order, so that a wrong device clock changes nothing; after several server errors in a row it stops and says so (F10.3).
- **The last change wins:** The server's state applies. The module learns what it overwrites and tells the other person (F10.5); the device shows a refused order with its reason (F10.8). A change to a deleted expense or payment is refused instead of creating it again; the history entry of the deletion marks it, which is why history entries never change (D7, F10.9).
- **Not everything works offline:** Poll answers, responses, expenses and payments travel as orders through the queue, but only expenses can be entered offline (F10.2, F10.4). Everything else goes straight to the API, voting included, so that no vote is ever stored on the device.
- **The server checks a ticked settlement payment itself:** It books the payment only if the pair and amount equal a settlement payment of its own calculation with the same ID, which device and server derive from the IDs of the pair's payments and past every ID a payment of the weekend has or had, so a device that calculates differently cannot book a wrong amount and a tick from before a deletion cannot bring the payment back; anything else is refused as a changed settlement, a tick of a deleted payment as deleted (F7.8, F7.20, F10.9).
- **Service worker:** It keeps the app on the device so that it starts without a network. It never stores API responses; those live only in the local state.
- **Pages of the app:** Server and service worker answer only the paths of a fixed list in `shared` with the UI; every other path goes to the network. A page that an operator places beside the app therefore stays reachable.
- **iPhone:** iOS does not transfer in the background; the app transfers the next time it is opened.

## Security and anonymity

### Sign-in

- **Invitation link:** It signs a person in without a password (F1.1). The secret follows the `#`, a part the browser never sends to the server; only the "Sign in" button creates the session, so that a link preview in a chat triggers nothing.
- **Session:** A cookie keeps the device signed in and is extended with use (F1.2). The app installed on the iPhone has its own storage and signs in with a short-lived code (F1.5).
- **Replacing:** A new link signs out all of the person's devices and deletes their codes and keys (F1.4).
- **First start:** If there are no people, the server creates the administrator and writes the administrator's link to the log once ([06-cicd.md](06-cicd.md), Own installation).

### Access

- **Key for AI:** A key acts as its person with that person's permissions; a "read only" key makes no changes at all (F11.3). Anything that issues access requires a session, including creating people, replacing links and setting the administrator flag, so that a deleted key leaves no access behind (F11.4).
- **Origin:** The server accepts changes only as JSON or as a file, and an `Origin` sent along must name the app's own address. This protects against requests from other sites, including those with a key and under `/mcp`.
- **Failed attempts:** After 30 unknown links, codes or keys within 15 minutes, the server rejects every sign-in and every request with a key from that address until the 15 minutes are over; devices already signed in keep working.
- **Headers:** Content-Security-Policy, HSTS and related headers are set in `server/src/core/security.ts`; search engines are locked out (N3).
- **External services** are called only by the server, so that no participant data goes to third parties.

### Votes

Nobody may see who voted how, not even the administrator (F4.8).

- Votes are in the database only while the round is running. Closing the round deletes them and overwrites them in the file and the write-ahead log (D2).
- No endpoint returns other people's votes. A vote never appears in the address of a request, in the local state or in a backup.

## Interfaces

### API

- **One for everyone:** The UI, the AI and the MCP server use the same endpoints under `/api` (F11.1). The OpenAPI description under `/api/docs` is generated from the zod schemas.
- **Without sign-in,** only `/api/health`, the invitation link page and sign-in with a code respond (F1.3).
- **Errors** come with a status and `{ "error": "<code>" }`, for invalid input with reason and field; the reasons are listed in [04-impl.md](04-impl.md), Code conventions. A weekend that someone may not see is treated as nonexistent (F2.12).
- **Changing an expense** through the API may leave out its shares and program item; the stored values then apply, and shares set by hand scale with a new amount (B11). An empty program item unlinks it.
- **Files** are served only by the API, after a permission check and without a public address (F6.7). Large files are streamed so that memory does not grow (N10).
- **Photos** arrive as one package of original and two thumbnails, so that a photo arrives completely or not at all. The device computes the thumbnails because a large photo would need more memory than the container has.

### MCP

The MCP server runs under `/mcp` and requires the same key as the API. That is enough for Claude Code and [custom connectors in claude.ai](https://claude.com/docs/connectors/custom/add-unlisted); OAuth is not needed. Setup: [06-cicd.md](06-cicd.md), AI access.

- **Only through the API:** A tool calls the API in the same process and passes the key along. The same permissions and validation apply (F11.2).
- **Stateless:** Each request gets its own server, so a deleted key takes effect from the next request on (F11.4).
- **No voting:** Voting remains the person's own business; through the API it still works with their key (F11.1).

### External services

| External service | Purpose | On failure |
| --- | --- | --- |
| Wikimedia Commons and Wikidata | Image suggestions per destination with author and license, stored locally (F4.12) | Card without image (F4.13) |
| [Frankfurter](https://frankfurter.dev), rates of the ECB and other central banks | Exchange rate when a currency appears for the first time (F7.6) | A scheduled job retries every 15 minutes, otherwise the rate is entered by hand |

For tests, `EXTERNAL_SERVICES=fake` replaces both with fakes that need no network ([04-impl.md](04-impl.md), Fakes of external services).

### Shortlist format

The shortlist comes as JSON. A pasted shortlist first lands on the server as a preview, so that the API and MCP can fill it as well (F11.5). The reference is `shared/fixtures/shortlist-2027.json` with 35 destinations; the root is an object with the list `destinations`, and each destination carries the fields the API uses to create a destination. If a required field is missing or a cost or temperature range runs backwards, validation names the destination and the field (F4.11); it ignores unknown fields, and at most 200 destinations are allowed.

### All destinations

Filter and order (B12) are a pure function in `shared`, so that a unit test proves them; the UI applies it to the shortlist from the destination finding and needs no endpoint of its own. The choice of filters and order is kept on the device like the color scheme, one for all weekends; a departure airport no longer offered by the shortlist is ignored. Details browse the filtered order of the moment they were opened. Without reception, the destinations already loaded can still be browsed; only editing is locked (F10.4).

## Scheduled jobs

Scheduled jobs run every minute in the app's process. Each one is repeatable; a second run has no effect. Besides the two below, they fetch missing rates again (External services), delete unused files (N9) and delete expired sessions and sign-in codes once a day (F1.7).

### Closing a round

A round ends when its deadline at 20:00 passes or when everyone has voted, provided there are at least two ballots; otherwise the deadline is extended (F4.14, F4.15, F4.22). The result, the deletion of the votes and the start of the next round happen in one transaction:

```mermaid
sequenceDiagram
    participant T as Scheduled job or last vote
    participant A as API
    participant D as Database
    T->>A: Close round
    A->>D: Begin transaction, round still open?
    A->>A: Result per B1 to B6, determine next round
    A->>D: Write result, delete votes, create next round
    A->>D: Commit transaction
```

If a vote arrives after the deadline but before the scheduled job, the server closes the round first. A round canceled for lack of voters (F4.22) ends without results and without votes; the view recognizes it by the missing results.

### Backup

Once a day a scheduled job writes a copy of the database to the data folder, without votes, and keeps 14 days (N2). The copy gets its name only once it is complete, so that a half-written backup never counts. For a copy elsewhere, the API gives the administrator the latest backup and all files (N2a). Restoring is described in [06-cicd.md](06-cicd.md), Backup and restore.

## New version

After a release, an open page loads the new version by itself as soon as no entry would be lost in doing so. If it lacks a part of the old version before then, such as the PDF viewer, it offers "Reload app" (N11); if loading a part fails only for lack of reception, it says that this requires reception instead. The procedure is explained in `web/src/sync/release.ts`, and the rules for new code are in [04-impl.md](04-impl.md), Code conventions.

## Languages

The UI exists in English and German (F12). Every text the UI shows comes from a language file; the components contain none.

- **Language files:** Each area has one file per language, so that the parts of the app can be changed independently. The English file defines the keys, and the German one carries the type of the English one, so that the type check reports every missing or surplus text. Texts with values are functions; plurals and lists come from `Intl`.
- **Shared texts:** Texts needed outside the UI, such as the template for the AI, the text for sharing and the formats of dates and amounts, are in `shared`; the export keeps its texts next to its code on the server.
- **Choice:** The UI keeps the chosen language on the device like the color scheme and switches without reloading (F12.2). The server knows no language per person; the export, the template for the AI and the text for sharing in API responses take the language from the request, otherwise from the browser's language, otherwise English (F12.4). The UI builds its text for sharing itself in its language.
- **Sorting:** Names are sorted and compared by Swiss German rules in both languages, because the order of equally good settlement payments depends on it (B10).
- **History without language:** The history stores dates and amounts without formatting and the subject without words, because an entry is written once and read in both languages; the UI formats them when showing them (F7.19). Entries written before version 0.7.0 keep their German text, because the app was not yet in use.
- **Data stays as entered:** Names of categories, destinations and program items are data and are not translated (F7.22).

## Open points

- **iPhone:** What can only be tested on the device is listed in [05-test.md](05-test.md), Deliberately not tested.
