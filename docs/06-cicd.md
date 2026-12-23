# CI/CD and operations

This document describes how a state of the code is checked and built, how the app is run, and what has to be done by hand in operation. Versioning is in [01-devplan.md](01-devplan.md) under "Versions". The code map at the end shows where things live in the repo.

## Principles

- The version comes from the Git tag alone.
- Builds are reproducible: the lock file is in the repo, and dependencies come only from it.
- A release is immutable. Image tags are never overwritten, and `latest` is not used.
- Database migrations are strictly additive, so that a rollback to the previous version stays safe; the exceptions are the moves to v0.7.0 and v0.8.0 ([04-impl.md](04-impl.md), Persistence).

## Checks

The pipeline checks the same as `npm run check` and `npm run test:e2e` locally, plus the image. The evidence per requirement is in [05-test.md](05-test.md). No check reads docs, Markdown or the session history, so a push that changes only them is not checked.

| Check | Scope |
| --- | --- |
| Format and lint | the whole repo, plus the boundaries of the MCP server and between modules |
| Types | `shared`, server, UI |
| Unit and store tests | calculation rules, permissions, sync, end of a round |
| Image | build it and start it on trial as in the stack, until `/api/health` answers |
| UI | Playwright in Chromium and WebKit against the built server ([05-test.md](05-test.md), Kinds of evidence) |

The fast checks run first. On GitHub, a workflow runs `npm run check` on every push and pull request; the UI tests and the image are checked before each release.

## Build

The image is built in two stages: the first bundles the UI and the server, and the final image contains only Node in the version from `.node-version`, the bundles and the migrations. It runs without root privileges on a read-only file system; only `/data` is writable. The version comes from the tag as the build argument `APP_VERSION`; without a tag it is `0.0.0-dev`.

## Environment variables

This list is binding.

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `APP_VERSION` | set by the build | `0.0.0-dev` | version without `v`, reported by `/api/health` |
| `BASE_URL` | in the Compose file | `http://localhost:<PORT>` | address in links and shared texts, the only origin allowed for changes; with `http`, `localhost` and `127.0.0.1` are allowed as well |
| `DATA_DIR` | no | `data`, `/data` in the image | data folder |
| `EXTERNAL_SERVICES` | no | `live` | `fake` replaces Wikimedia and the exchange rate service with fakes that need no network |
| `HOST` | no | `127.0.0.1`, `0.0.0.0` in the image | address the server listens on |
| `PORT` | no | `3000` | port of the server |
| `TZ` | no | `Europe/Zurich` | time zone for deadlines, the backup and the current day; an invalid zone aborts the start |

## Own installation

`docker/compose.example.yml` builds and runs the image with the limits of production. A reverse proxy with TLS on the same host forwards to `127.0.0.1:3000` and lets requests of up to 34 MB, one photo, through.

1. Set `BASE_URL` in the Compose file to the public address.
2. Create the data folder `docker/data` owned by 1000:1000; if it is missing, the container does not start ("unable to open database file").
3. Start with `docker compose -f docker/compose.example.yml up -d --build` from the repository root.
4. On the first start without any people, the app creates the administrator and writes the administrator's invitation link once to the container log (`invitation link for the administrator`). If you do not want it to stay valid there, replace it under Manage after signing in.

## Restoring administrator access

If all of the administrator's links and devices are lost, a command in the running container outputs a new link. It replaces the link of the first administrator created, which signs out that administrator's devices and deletes their keys (F1.4), and writes the new link only to its own output.

```sh
docker exec hangover node server/dist/main.js admin-link
```

## Backup and restore

The app backs up the database daily from 03:30 in the time zone `TZ` as `hangover-<date>.db` under `/data/backups` and keeps 14 days (N2). The backups are on the same server; a copy elsewhere is up to the operator (N2a).

**To restore** after losing the database:

1. Stop the container.
2. Remove `hangover.db`, `hangover.db-wal` and `hangover.db-shm` from the data folder, otherwise SQLite mixes in the old log. Put the chosen backup in as `hangover.db`, owned by 1000:1000.
3. Restore missing files under `files/` from the copy (`files/<sha256>` for each entry of the file directory), owned by 1000:1000.
4. Start the container, check `/api/health` and sign in. If the start or writing fails, check the owners first.

Afterwards:

- Weekends, expenses, balances and photos are as they were at the time of the backup; whatever was added later, at most one day, is missing.
- Sign-ins stay valid, even on devices that were signed out after the backup, and a link replaced after the backup is valid again. Check "Signed-in devices" and, where needed, sign out devices or replace links (F1.4, F1.6).
- Closed rounds keep their result; running rounds have no votes.
- For a missing file under `files/`, the app answers with 404; everything else works.
- No new backup is made on the same day, because the file for that day already exists; it stays as a fallback copy, and from the next day on the backups again reflect the state of the database.

## AI access

An AI accesses the API and MCP with a key ([03-arch.md](03-arch.md), MCP). The administrator creates it under Manage, "AI access"; the app shows it only once. It belongs in the client's configuration, never in the repo. The examples use the address `https://hangover.example.org`.

- **Claude Code:** Without `--scope`, the entry applies only to the current project and is stored in the user's configuration.

  ```sh
  claude mcp add --transport http hangover https://hangover.example.org/mcp --header "Authorization: Bearer <key>"
  ```

- **claude.ai:** a [custom connector](https://claude.com/docs/connectors/custom/add-unlisted) with the address `https://hangover.example.org/mcp` and the header `Authorization: Bearer <key>`.
- **API directly:** `curl -H "Authorization: Bearer <key>" https://hangover.example.org/api/weekends`; `/api/docs` describes all endpoints, with the same header.

**Reading errors:** The `whoami` tool names the person the key belongs to. 401 means the key is unknown or deleted; 403 on a tool that changes something means "read only" or a missing permission of the person; 429 means too many unknown keys came from this address, and the lockout ends after 15 minutes. Locally, the same applies with `http://localhost:3000/mcp`.

## Secrets

The app itself needs no secret: it generates invitations, sessions and keys itself and stores only their hash.

## Code map

| What | Where |
| --- | --- |
| Checks on GitHub | `.github/workflows/check.yml` |
| Image | `docker/Dockerfile` |
| Template for an own installation | `docker/compose.example.yml` |
| Backup | `server/src/core/backup.ts` |
| `admin-link` command | `server/src/main.ts`, `server/src/core/auth.ts` |
| Trust in the proxy | `trustProxy` in `server/src/app.ts` |
