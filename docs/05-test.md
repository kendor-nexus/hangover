# Tests

Every requirement from [02-spec.md](02-spec.md) is proven by automated tests, except for the exceptions below. Nobody tests by hand; what only a real device shows is listed under "Deliberately not tested".

## Principles

**No full coverage.** We test where an error stays silent and becomes expensive: domain logic that derives numbers or decisions from data, and procedures that change data. A coverage threshold would only produce trivial tests.

**German browser tests.** The browser tests run in German and find elements by their German labels. The type check proves that every English text exists, and one test shows each view in English (F12); a second full run in English would double the browser run.

**Two commands.** `npm run check` runs format, lint, types and the unit, store and API tests, `npm run test:e2e` runs the UI tests; the pipeline runs both ([04-impl.md](04-impl.md), Local development). Wikimedia and the exchange rate service are replaced by fakes in all tests.

## Kinds of evidence

| Short name | Meaning |
| --- | --- |
| **Unit** | Test in `shared` without database and external services |
| **Store** | Test in `server` against a real SQLite file, a separate one per test |
| **API** | Test against the running API or with an MCP client, checking responses and permissions |
| **E2E** | Playwright against the built server in Chromium on the phone (360 × 698, the app area of the UI draft's phone formats); layout, device, offline and browser tests also on desktop (1280 × 800) and in WebKit, WebKit desktop only in the pipeline; in German, one walk through every view in English |
| **Scenario** | A procedure from "Test scenarios" through the whole data path |

**Invented test data:** fantasy names, `example.org` addresses, fixtures made by the project itself and without metadata.

## Evidence per requirement

Each test names in its title the IDs it proves, such as "B8 even share" or "F6.3, F6.6 to F6.11: documents …". To find the evidence for a requirement, search for its ID in the test files. The docs check script (`node scripts/check-docs.mjs`) reports every ID of the spec that no test names and that is not listed here as an exception.

Exceptions:

- **N2a** open: proven with scenario 2 once a copy outside the server exists.

## Safeguards without their own ID

These rules from [03-arch.md](03-arch.md), Security and anonymity, and from [06-cicd.md](06-cicd.md), Environment variables, are not carried by any single requirement; they are tested nonetheless:

- Changes only as JSON and from the app's own origin, also with a key and under `/mcp`
- Session cookie with the prefix `__Host-` under `https`
- Security headers on every response, HSTS only under `https`; the built UI loads without violating the Content Security Policy
- Limited failed attempts per address, unknown keys count as well
- Administrator link only at the first start, a new one only with `admin-link`
- An invalid time zone `TZ` aborts the start
- SQLite needs no temp folder
- Missing or wrong content on upload returns 400 instead of 500
- No UI text outside the language files, checked by `npm run check`
- Rights per role and action
- Migrations run once, keep their checksum and stay additive
- Invalid input is refused with a reason

## Test scenarios

Two procedures run through the whole data path with real data.

- **Scenario 1** is the data path that the browser and API tests cover step by step against fakes, without camera and device functions; each step is proven by the tests named with its IDs, and an error in one of them stops the release.
- **Scenario 2** runs after every change to the backup.

### Scenario 1: From invitation link to backup

Starting point: empty database, administrator from the startup log, three participants, the reference shortlist, exchange rate service and Wikimedia as fakes. The date in step 3 starts today; otherwise the app rejects photos and the document would not be due. The API tests check keys and MCP (F11).

| Step | Action | Expected | IDs |
| --- | --- | --- | --- |
| 1 | Administrator opens the invitation link, creates weekend and people, replaces a link | Sign-in only after "Sign in", old link and its devices locked, without access only a neutral page | F1.1, F1.3, F1.4, F2.1 |
| 2 | Participant signs in, installs the app, signs in there with a sign-in code | Session persists, installed app starts without browser bar | F1.2, F1.5, N7 |
| 3 | Answer the date poll with two options, fix one | Weekend has a date, Yes to the option becomes a yes response, If needed becomes Maybe | F3, F5.3 |
| 4 | Enter a missing response on someone's behalf | Everyone's responses and the count are correct | F5.1, F5.2 |
| 5 | Paste the shortlist (35 destinations), change the preview, take over | Destinations with suggested image, missing image without image | F4.1, F4.2, F4.9 to F4.13 |
| 6 | Preliminary round: everyone votes by swiping, one person last | Round ends with the last vote, final with at most eight destinations, nobody sees others' votes | F4.3, F4.4, F4.8, F4.14, F4.16 |
| 7 | Final with ranking and veto, runoff on a tie | Winner becomes destination of the weekend, votes deleted | F4.5 to F4.7, F4.18, D2 |
| 8 | Create the program: flight, hotel, excursion, boarding pass for one person | Program by day, document only for the person and the organizer, on top from the day before | F6.1 to F6.8 |
| 9 | Network off: open program and boarding pass, enter an expense in EUR with receipt | Everything from the device state, expense "not yet transferred", rate missing | F10.1, F10.2, F10.6 |
| 10 | Network back | Exactly one entry, rate saved, expense converted; second device has the same state | F10.3, F7.5, F7.6 |
| 11 | Expenses with several payers and unequal split, enter a payment, change an expense on two devices | Totals correct, last change wins, other person informed, history complete | F7.1 to F7.3, F7.10 to F7.13, F7.19, F10.5 |
| 12 | Settle: balances, check off settlement, download PDF and Excel | Balances sum to zero, all at zero after checking off, files match the view | F7.2, F7.8, F7.15 to F7.17 |
| 13 | Upload a photo in original, download it, close the weekend | Checksum equal, weekend in the archive, expenses locked, photos can still be added | F8.1, F8.3, F8.5, F2.3, F2.6, D6 |
| 14 | Trigger the daily backup | Backup without votes, 14 days kept | N2, F4.8 |

### Scenario 2: Restore

The latest backup and the file directory are fetched, on the server or from a copy outside it (N2a), and restored into an empty data folder as described in [06-cicd.md](06-cicd.md), Backup and restore. The state described there is expected. On the server it has to be repeated with the first real backup.

## Deliberately not tested

| Not tested | Why |
| --- | --- |
| Installing and starting without browser bar on Android, Windows and Mac (N7) | Playwright checks manifest, icons and installability in Chromium; only a device shows the installation (scenario 1, step 2) |
| Safari on iPhone and iPad, installing on iPhone (N5, N7) | Nobody in the group has an iPhone (R1); WebKit in Playwright covers the standard paths |
| Screen stays awake on iPhone in the installed app (F6.10) | Only a real device shows wake lock |
| Sign-in code in the installed iPhone app (F1.5) | Safari and the home screen have separate storage ([WebKit 181849](https://bugs.webkit.org/show_bug.cgi?id=181849)), visible only on the device |
| Deletion of local data after 7 days without use, no background sync on iOS | Behavior of iOS ([WebKit blog](https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/)); for installed apps their own use counts |
| HEIC on iPhone, large originals (24 or 48 megapixels) over mobile data, decoding them on the phone | Depends on Safari and the device; Playwright checks a small HEIC and a JPEG with 3000 × 2000 pixels |
| Color of the Android navigation bar (N7) | `theme-color` and the dark color of the manifest are checked; only the device shows which bar takes which color, and Chrome takes over a changed manifest only with a delay |
| Bottom system inset on the phone (N4, F4.27) | Playwright sets `env(safe-area-inset-bottom)` only in Chromium, where a test checks menu bar, buttons and a dialog; in WebKit and on a device the real inset of the gesture bar or the home indicator stays unchecked |
| Phone with larger font size (N5) | Playwright checks from 320 px; only the device shows the real font setting |
| Firefox, Edge and Safari on the Mac (N5) | Edge shares its engine with Chrome; Firefox stays untested |
| Real loss of signal, camera, speed on the phone | Only a device shows them; Playwright switches the browser offline instead |
| Exchange rate service and Wikimedia live | Fakes in all tests; an outage is handled by F4.13 and F7.5 |
| Load and multi-user operation | At most 8 people (A2) |
| "Reload app" with two real builds (N11) | Needs a rollout of a second build; Playwright checks the reload against a simulated new version |
