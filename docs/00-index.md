# Project documentation – Index

**Project:** hangover — web app for information and organization of the yearly men's weekend.

## Documents

| No. | Document | Content |
| --- | --- | --- |
| 01 | [Development plan](01-devplan.md) | Approach, working on the code, documentation rules, commits, versions, ideas, risks |
| 02 | [Requirements](02-spec.md) | Assumptions, permissions, domain data model, calculation rules, functional requirements, state models, UI concept, quality requirements |
| 03 | [Architecture](03-arch.md) | Technical framework, building blocks, data model, sync, security, interfaces, scheduled jobs, new version, languages |
| 04 | [Implementation](04-impl.md) | Directory layout, configuration, persistence, code conventions, tests in the code, local development, code map |
| 05 | [Tests](05-test.md) | Evidence per requirement, test scenarios, what is deliberately not tested |
| 06 | [CI/CD and operations](06-cicd.md) | Checks, build, environment variables, own installation, administrator access, backup, AI access |

The only supplement is the clickable [UI draft](02-spec-ui.html) for the requirements. How to work on the repo is governed by the development plan, summarized for contributors and AI agents in [AGENTS.md](../AGENTS.md).

## Glossary

Only terms specific to the project or in need of explanation, in alphabetical order; the rules for them are in the spec.

| Term | Meaning |
| --- | --- |
| App area | Phone screen less status bar and navigation bar, the size of the phone formats |
| Backup | Daily copy of the database on the server |
| Balance | What a person is owed or owes |
| Ballot | All votes of one person in one round |
| Exchange rate | Francs per unit of a foreign currency, one per weekend |
| Final | Round of destination finding with ranking and veto |
| History | Unchangeable list of the changes to expenses, payments and rates |
| Invitation link | Personal link that signs in without a password |
| Key | Access of an AI to the API and MCP on behalf of a person |
| Local state | Copy of the weekends on the device, from which the UI reads |
| MCP | Model Context Protocol, a standard through which AI applications use the tools of an app |
| Module | Separate part of a weekend with its own data and views, such as the expenses |
| Number | Running number of an expense within the weekend |
| Open entry | Entry saved on a device but not yet transferred |
| Order | Change that a device puts into its queue and sends to the server |
| Payment | Money one person gives another outside of an expense |
| Personal document | File for a program item meant for exactly one person, such as a boarding pass |
| Preliminary round | First round of destination finding with yes or no per destination |
| Program item | Flight, hotel or excursion of a weekend |
| Rappen | Hundredth of a Swiss franc, the smallest unit of an amount in francs |
| Runoff | Round held when there is a tie for the win |
| Settlement payment | Payment suggested by the app that evens out the balances |
| Shortlist | List of possible travel destinations that an AI creates outside the app |
| Sign-in code | Short-lived code with which the app installed on the home screen signs in |
| Tiebreak round | Round among the destinations tied on yes votes when more than eight destinations would reach the final |
| Unfix | Take back a date that has been fixed |
| Veto | Vote against a destination in the final |
| Weekend | The yearly men's weekend, a separate entry in the app |
