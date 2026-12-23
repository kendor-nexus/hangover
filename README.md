# hangover

A web app for a group of friends planning a yearly weekend trip together: find a date, agree on a destination, keep the program and the tickets in one place, and split the costs fairly. It runs on your own server, works offline on the phone, and lets an AI assistant help through its own API and MCP server.

<p>
  <img src="docs/images/dates.png" alt="Date poll with everyone's answers" width="200">
  <img src="docs/images/vote.png" alt="Preliminary round: swipe yes or no per destination" width="200">
  <img src="docs/images/destinations.png" alt="All destinations of the shortlist" width="200">
  <img src="docs/images/overview.png" alt="Overview of a weekend" width="200">
  <img src="docs/images/program.png" alt="Program by day" width="200">
  <img src="docs/images/expenses-list.png" alt="List of expenses" width="200">
  <img src="docs/images/expenses-balances.png" alt="Balances of the group" width="200">
</p>

**Status:** In use by one group. The UI is in English and German.

## Features

- **Sign-in without passwords:** a personal invitation link per person, plus a short sign-in code for the installed app.
- **Date poll and responses:** everyone marks the dates that suit them; once the date is fixed, everyone confirms or declines.
- **Destination finding:** a shortlist of destinations that everyone can browse, filter and sort, an anonymous preliminary round by swiping, and a final of up to eight destinations with ranking and veto.
- **Program:** flights, hotel and excursions by day, with documents, including boarding passes visible only to their owner and the organizers.
- **Expenses:** several payers, unequal splits, foreign currencies with one rate per currency and weekend, balances and a settlement with the fewest payments, exported as PDF and Excel.
- **Photos** in original quality, HEIC included.
- **Offline first:** the app can be installed, shows everything without a connection and records expenses that it sends once it is back online.
- **AI access:** a key per person for the REST API (documented under `/api/docs`) and an MCP server under `/mcp`.

## Quick start

You need Node in the version from `.node-version`.

```sh
npm ci
npm run dev
```

The server prints the invitation link of the administrator on the first start; open it to sign in. All commands are in [docs/04-impl.md](docs/04-impl.md), Local development.

## Running it with Docker

`docker/compose.example.yml` builds the image and runs it read-only, without root and with a memory limit. Set `BASE_URL` to your public address, create the data folder and start it; the steps, the environment variables and backup and restore are in [docs/06-cicd.md](docs/06-cicd.md).

```sh
docker compose -f docker/compose.example.yml up -d --build
```

## Documentation

The requirements, the architecture and the rules for working on the code start at [docs/00-index.md](docs/00-index.md); a clickable [UI draft](docs/02-spec-ui.html) shows every view.

| Folder | Content |
| --- | --- |
| `shared/`, `server/`, `web/` | Shared schemas and rules, server with API and MCP, UI |
| `e2e/` | UI tests with Playwright |
| `docker/` | Image and Compose template |
| `scripts/` | Helper scripts for the repo |

## Contributing

Contributions are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md). The working rules for people and AI agents are in [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)
