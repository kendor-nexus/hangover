# Requirements

The app organizes the yearly men's weekend, from the date poll through destination, flight, hotel and excursions to settling the shared expenses, and keeps every weekend in the archive. This file defines what the app does; the [UI draft](02-spec-ui.html) shows how it looks.

## Numbering

| Prefix | Meaning |
| --- | --- |
| `An` | Assumption about the environment and usage |
| `Dn` | Data rule, always applies |
| `Bn` | Calculation rule |
| `Fn.m` | Function, grouped by feature `Fn` |
| `Nn` | Quality requirement |

Assigned IDs are never reused or renumbered; merged ones are dropped and their gaps remain.

## Environment and assumptions

- **A1** The weekend takes place once a year, usually as a long weekend from Thursday to Sunday.
- **A2** Typically 4 to 8 people take part.
- **A3** The next weekend takes place from Thursday, September 23, to Sunday, September 26, 2027; the date was found outside the app, and the responses will probably also be collected outside it.
- **A4** The participants share a group chat and read news there.
- **A5** On the road, reception is lost at times.
- **A6** The constraints of a weekend, such as flight time, budget and focus, are set outside the app; an AI derives the possible destinations from them, also outside the app.

## Users and access

The app knows three roles. Participant and organizer apply per weekend, the administrator to all weekends; each role may do everything the previous one may. Anyone without valid access sees only the neutral start page (F1.3).

| Action | Participant | Organizer | Administrator |
| --- | --- | --- | --- |
| Read content, respond for oneself, vote after a yes response | ✓ | ✓ | ✓ |
| Sign up for and withdraw from excursions | ✓ | ✓ | ✓ |
| Record expenses and payments, check off settlement payments, add the weekend's own categories | ✓ | ✓ | ✓ |
| Upload photos and one's own personal documents | ✓ | ✓ | ✓ |
| Change or delete one's own expenses, payments and photos | ✓ | ✓ | ✓ |
| Change the weekend's title, participants and workflow, close the weekend | – | ✓ | ✓ |
| Add and delete date options, fix, unfix or enter the date | – | ✓ | ✓ |
| Enter other people's responses | – | ✓ | ✓ |
| Take over and change the shortlist, start, extend and close rounds, enter or switch the destination | – | ✓ | ✓ |
| Edit the program, provide documents for everyone and for others | – | ✓ | ✓ |
| Change exchange rates, change or delete other people's expenses, payments and photos | – | ✓ | ✓ |
| Create weekends, appoint organizers, invite people and replace their links | – | – | ✓ |
| Maintain the categories of all weekends, manage keys for AI, download the backup | – | – | ✓ |

- **Own** expenses, payments and photos are those a person recorded or uploaded, and for expenses and payments also those the person paid.
- **A key for AI access** acts with the permissions of the person who creates it (F11.3). The app hands out access only to signed-in devices, so that a deleted key leaves none behind (F11.4).
- **Signed-in devices** are visible to each person only for themselves (F1.6); the administrator sees only their number per person.

## Domain data model

```mermaid
classDiagram
    Person "1" -- "0..*" Participation
    Person "1" -- "0..*" AccessKey
    Weekend "1" -- "1..*" Participation
    Weekend "1" -- "0..*" DateOption
    DateOption "1" -- "0..*" DateAnswer
    Participation "1" -- "0..*" DateAnswer
    Weekend "1" -- "0..*" Destination
    Weekend "1" -- "0..*" Round
    Round "0..*" -- "1..*" Destination
    Round "1" -- "0..*" Vote
    Participation "1" -- "0..*" Vote
    Weekend "1" -- "0..*" ProgramItem
    ProgramItem "1" -- "0..*" SignUp
    Participation "1" -- "0..*" SignUp
    ProgramItem "1" -- "0..*" Document
    Participation "0..1" -- "0..*" Document
    Weekend "1" -- "0..*" Expense
    ProgramItem "0..1" -- "0..*" Expense
    Expense "1" -- "1..*" PayerAmount
    Expense "1" -- "1..*" Share
    Expense "1" -- "0..*" Receipt
    Weekend "1" -- "0..*" HistoryEntry
    Participation "1" -- "0..*" PayerAmount
    Participation "1" -- "0..*" Share
    Weekend "1" -- "0..*" Rate
    Weekend "1" -- "0..*" Payment
    Weekend "1" -- "0..*" Category
    Category "0..1" -- "0..*" Expense
    Weekend "1" -- "0..*" Photo
```

### Data catalog

| Entity | Attribute | Required | Range of values |
| --- | --- | --- | --- |
| Person | Name | yes | unique |
| Person | Administrator | yes | yes, no |
| AccessKey | Name, person, permissions | yes | text, person, read only or read and write |
| AccessKey | Last used | no | date and time |
| Weekend | Title | yes | text |
| Weekend | Start, end | no | date, end not before start |
| Weekend | Destination | no | text or a destination of the shortlist |
| Weekend | Handling of date poll, responses and destination finding, each | yes | in the app, outside |
| Weekend | Answers of the date poll become responses | yes | yes, no; default no |
| Participation | Role | yes | participant, organizer |
| Participation | Response | no | Yes, No, Maybe |
| Participation | Note | no | text |
| DateOption | Start, end | yes | date, end not before start |
| DateAnswer | Answer | yes | Yes, If needed, No |
| Destination | City, country, character, short profile | yes | text |
| Destination | Flight: departure airports, flight time, direct, airlines | yes | airport codes, hours, yes or no, text |
| Destination | Cost per person: flight, lodging, food and nightlife, excursion, total from and to | yes | Swiss francs, whole numbers |
| Destination | Nightlife, food and drink | yes | text |
| Destination | Day trips: destination, description, travel | no | list, text |
| Destination | Weather: temperature from and to, description | yes | degrees Celsius, text |
| Destination | Events, notes | no | text |
| Destination | Image with image credit | no | image, an own one reduced to at most 1280 px; text |
| Round | Kind | yes | preliminary round, tiebreak round, final, runoff |
| Round | Deadline | yes | date and time |
| Round | Result per destination | no | yes votes, points, vetoes or votes; a note if lots decided |
| Vote | Content | yes | per kind of round: yes or no, rank and veto, or choice |
| ProgramItem | Kind | yes | flight, hotel, excursion |
| ProgramItem | Title, start | yes | text, date and time |
| ProgramItem | End, place or address, time zone of the place, flight number, booking number, cost, note | no | text, date and time, time zone (default Europe/Zurich); cost as text or as an amount with currency, without effect on the settlement |
| SignUp | Attending | yes | yes, no; without a sign-up not attending |
| Document | Title, file | yes | text, PDF, JPEG, PNG or WebP up to 20 MB |
| Document | For | no | one person, at most one document per person and program item; empty means for everyone |
| Expense | Title, date | yes | text, date |
| Expense | Amount | yes | greater than 0, at most 10 billion units, decimal places per ISO 4217 (such as 2 for RSD, HUF and ALL, 0 for ISK, JPY and KRW, 3 for TND) |
| Expense | Currency | yes | Swiss francs, the currencies of the ECB, the remaining European ones, and AED, EGP, MAD and TND |
| Expense | Number | yes | whole number from 1, per weekend one more than the highest existing one on arrival at the server (B8) |
| Expense, Payment | Recorded by | yes | person |
| Receipt | File | yes | image, reduced to at most 1600 px and 2.5 MB |
| HistoryEntry | Time, person, kind, subject | yes | date and time, person, recorded, changed or deleted, expense, payment, rate or unfixed date |
| HistoryEntry | Via AI | yes | yes, no |
| HistoryEntry | Old and new value | no | per changed attribute |
| PayerAmount | Amount | yes | greater than 0, in the currency of the expense |
| Share | Amount | yes | in the currency of the expense; at least 1 % when set by hand (B11), 0 only as a rounding result (B8) |
| Share | Set by hand | yes | yes, no |
| Share | Order of the change by hand | no | whole number, higher is later (B11) |
| Category | Name | yes | text, unique regardless of upper and lower case; list for all weekends (F7.22) or the weekend's own (F7.14) |
| Rate | Currency, Swiss francs per unit | yes | currency from the catalog except Swiss francs, greater than 0 and at most 1000, at most nine decimal places |
| Payment | From, to, amount, date | yes | two different people, greater than 0, date |
| Photo | Original, small and large thumbnail, width, height, file name, uploaded by | yes | JPEG, PNG, WebP or HEIC up to 30 MB; person |

### Data rules

- **D1** Anyone who takes part in the weekend and has responded yes is entitled to vote; if the participation or the yes response is withdrawn during a round, the app deletes this person's ballot in the running round.
- **D2** After a round ends, only the results per destination are kept; the individual votes are deleted.
- **D3** The payer amounts and the shares of an expense each add up to exactly its amount, in its currency and converted to Swiss francs.
- **D4** Accounts are settled in Swiss francs.
- **D5** Anyone involved in an expense or payment of a weekend cannot be removed from the weekend; the individual expense remains changeable.
- **D6** Expenses can be recorded from the moment the weekend is created, so that flight and hotel are settled too. In the archive, expenses, rates and payments are locked, while photos can still be added.
- **D7** History entries can be neither changed nor deleted.

## Calculation rules

### Destination finding

- **B1 Finalists** The five destinations with the most yes votes; a destination without a yes does not advance. In a tie for fifth place, all tied destinations advance, provided there are at most eight in total. *Examples:* yes votes 7, 6, 6, 5, 4, 4, 2 → six destinations in the final; 7, 6, 6, 5, 4, 4, 4, 4, 2 → eight.
- **B2 Points** With n destinations in the final, first place gives n−1 points and each further place one less, so the last place gives 0; a destination's points are the sum over all people.
- **B3 Veto** A destination with two or more vetoes is eliminated. If that would eliminate all destinations, the vetoes do not count.
- **B4 Winner** The remaining destination with the most points; in a tie on points, the one with fewer vetoes, unless the vetoes do not count (B3). *Examples:* destination X with 27 points and 2 vetoes, destination Y with 24 points and 1 veto → Y wins; X and Y both with 24 points, X with no veto and Y with 1 → X wins.
- **B5 Tiebreak round of the preliminary round** If more than eight destinations would reach the final, each person chooses among the tied ones as many destinations as are still missing up to five; those with the most votes advance. In another tie, all tied destinations advance provided there are at most eight in total; otherwise lots decide up to five, which is noted in the result. *Example:* yes votes 6, 6, 5, 3, 3, 3, 3, 3, 3 → three destinations are set, and everyone chooses two of the remaining six.
- **B6 Runoff of the final** In a tie for the win, each person chooses one of the tied destinations; the one with the most votes wins, and in another tie lots decide among those with the most votes, which is noted in the result.
- **B12 Filter and order of all destinations** A destination is shown if the search text occurs in its city, country, character or short profile regardless of upper and lower case, one of its departure airports is chosen, its total cost from is at most the cost limit, its flight time is at most the time limit, and, with "Direct flights only", it is reached directly; a filter without a choice lets everything through. The order is by total cost from or flight time ascending, by the highest temperature descending, or by city; equal values are ordered by city. *Example:* cost limit 700 → a destination from 680 to 930 CHF is shown, one from 720 to 800 CHF is not.

### Expenses

- **B7 Conversion** Amount in Swiss francs = amount in foreign currency × rate of the weekend, rounded half up to the rappen. *Example:* 45.50 EUR at a rate of 0.9350 → 42.54 CHF. The app rounds a rate from the exchange rate service with more than nine decimal places to nine; this shifts an expense of up to 20 million units by at most 0.01 CHF. With several payers it rounds each payer amount separately, and the first payer carries the remainder (F7.11); the shares divide the amount in Swiss francs (B8, B11).
- **B8 Share** The amount divided by the number of people involved, rounded down to the rappen; the remaining rappen go out one at a time in turn, in the order in which the people were added to the app. For the expense with number n, the person at position n starts, counted in a circle over the people involved, so that nobody is permanently at a disadvantage. *Example:* 100.00 CHF among three people → 33.34, 33.33, 33.33 for the first expense, 33.33, 33.34, 33.33 for the second.
- **B9 Balance** Amounts paid − own shares + payments made − payments received. The sum of all balances is zero.
- **B10 Settlement** The smallest number of payments that brings all balances to zero, for up to 14 people with an open balance; with more, at most one payment fewer than the number of these people. *Example:* balances +200, −100, −100 → two payments of 100. If several solutions are equally good, the larger amounts go first, then the name decides; the result is therefore always the same.
- **B11 Unequal split** An amount or percentage set by hand stays put, and the rest is spread evenly (B8) among the people without their own figure; if all the others have one, the one least recently changed by hand adjusts. A figure is at least 1 % and at most the amount minus 1 % for each other person, with 1 % rounded up to the rappen. If an adjusting person would be left with less than 1 %, all the others share the rest in proportion to their previous shares, each with at least 1 %, and the people without their own figure split their part of it evenly again. If the amount or rate changes, the figures scale in the same proportion; the amount is what gets stored, and the percentage is only an input aid. *Examples* for 100 CHF among three people, changed one after the other: first to 60 → 60, 20, 20; second to 30 → 60, 30, 10; third to 50 → 20, 30, 50; second to 150 → 1, 98, 1.

## Functional requirements

### F1 — Access

- **F1.1** When someone opens their personal invitation link, the app signs them in without a password.
- **F1.2** The app keeps a signed-in person signed in on their device.
- **F1.3** If someone calls up the app without valid access, then it shows a neutral start page without names, place and date.
- **F1.4** When an invitation link is replaced by a new one, the app blocks the old link, signs out all of the person's devices, lets their open sign-in codes expire and deletes their keys (F11.3).
- **F1.5** If the app installed on the device has no sign-in, then it asks for a sign-in code that a signed-in device or the page of the invitation link shows; a code is valid once and for 10 minutes, and a new one replaces the older ones.
- **F1.6** The app shows a person the devices they are signed in on, with name, day of sign-in and last use to the day, and on request signs out a single other one; of the device it stores only the name, neither the browser identifier nor the IP address. Every sign-out lets the person's open sign-in codes expire, so that a signed-out device cannot come back with a code fetched earlier.
- **F1.7** The app deletes expired sessions and sign-in codes once a day.

### F2 — Weekends and modules

- **F2.1** The app keeps each weekend as a separate entry with its own participants and organizers and does not allow the last participation of a weekend to be removed.
- **F2.2** The app divides a weekend into modules: date poll, responses, destination finding, organization, expenses and photos.
- **F2.3** The app shows past weekends with all their content in the archive.
- **F2.4** If the date poll, responses or destination finding of a weekend are set to "outside the app", the app accepts their result directly, the destination only once no round is running anymore, and accepts no answers of its own for this step.
- **F2.5** The app shows the current step of the weekend and who still owes something for it. For a step outside the app, these are the organizers until they have entered the result, for the responses until every participant has a response. With the destination finding outside, the app moves the weekend from the responses to the destination step once every participant has a response, and back while a participant lacks one.
- **F2.6** When a weekend is closed, the app moves it to the archive and locks its expenses.
- **F2.7** The app runs several weekends at the same time, even while one is still being settled and the next one is already being planned.
- **F2.8** The app shows all weekends with date, destination and status (state according to the state model Weekend) in a list, separated into current and archive.
- **F2.9** The app names the selected weekend in every view and allows switching to another one from there.
- **F2.10** When someone opens the app, it shows the running weekend, otherwise the one being settled, otherwise the next planned one, otherwise the most recent one in the archive.
- **F2.11** When a weekend is created, the app suggests the participants, organizers and settings of the last weekend.
- **F2.12** The app shows a person only the weekends they take part in and only the people of these weekends; organizers see all people for selecting participants, and the administrator sees all weekends and people.

### F3 — Date poll

- **F3.1** The app puts several date options up for a poll and lets organizers add and delete options as long as no date is fixed.
- **F3.2** As long as no date is fixed, the app accepts the answer Yes, If needed or No per person and date option.
- **F3.3** When a date option is fixed, the app takes it over as the date of the weekend.
- **F3.4** The app shows all participants who gave which answer to which option.
- **F3.5** As long as the weekend is at the responses step, or at the destination step with the destination finding outside, and the date poll runs in the app, the app unfixes a fixed date on an organizer's request after a confirmation prompt: the weekend then has no date, the poll is open again with its options and answers, and the history records the unfixing. Responses from fixing the date (F5.3) revert to the response before, and the note stays; responses given by hand stay but apply only to the unfixed date. Anyone who only changes the note has not responded by hand. In the archive, the app refuses to unfix the date.
- **F3.6** After a date has been unfixed, the app shows above the date poll who unfixed it and when, until a date is fixed again.

### F4 — Destination finding

Shortlist:

- **F4.1** The app takes over a shortlist created outside in JSON format ([03-arch.md](03-arch.md), Shortlist format), without a limit in terms of content and technically with at most 200 destinations; a new shortlist replaces the previous one as long as no preliminary round has been started, after that it lets the organizer change individual destinations. On the organizer's request, it takes over the shortlist from the preview with or without starting the preliminary round; if the start fails, everything stays in the preview.
- **F4.2** The app shows for each destination its character, short profile and a uniform fact sheet with flight, cost, nightlife, food and drink, day trips, weather, local events and notes.
- **F4.9** The app provides a template for the request to the AI whose answer can be pasted as a shortlist; the desired number of destinations can be set in the template, defaults to 20 and does not limit the takeover.
- **F4.10** When the AI's answer is pasted, the app shows the recognized destinations in a preview in which every detail can be changed before the takeover.
- **F4.11** If the pasted answer is not readable JSON, a destination lacks required details (Shortlist format in [03-arch.md](03-arch.md)) or its cost or temperature "from" is greater than "to", then the app names the destination and field and takes over nothing.
- **F4.12** The app suggests up to four images with image credit per destination, selects the first and allows choosing another one or replacing it with an own one; if the city or country changes, it searches for new suggestions, and an own image stays.
- **F4.13** If no image can be found for a destination, then the app shows its card without an image.
- **F4.23** Through API and MCP, the app takes over an image from Wikimedia Commons, given by the page of the file, with image credit as the selected image of a destination; it refuses another address or a file that cannot be loaded as an image. If the city or country changes, the image is dropped like the suggestions (F4.12).

All destinations:

- **F4.24** From the takeover of the shortlist, the app shows every participant of the weekend all its destinations as cards with image, city, country, character, short profile, total cost and flight time; until the preliminary round starts these cards are the view of the destination finding, during every round and after the decision they open through "All destinations".
- **F4.25** The app filters and orders the cards by search text, departure airports, cost limit, time limit, "Direct flights only" and order (B12), shows how many of how many destinations are shown, and keeps the choice on the device.
- **F4.26** In the details of a destination opened from the cards, the app moves to the previous and the next destination in the filtered order, by button and on the desktop also with the arrow keys.

Rounds:

- **F4.3** As long as the preliminary round is running, the app accepts a yes or no per person and destination, one destination after the other by swiping, on the desktop also with the arrow keys.
- **F4.27** As long as someone votes in the preliminary round on the phone, the app shows the destination card and the yes and no buttons together between the title bar and the menu bar, without scrolling, in the upright phone format of the UI draft.
- **F4.4** When the preliminary round ends, the app determines the destinations of the final (B1).
- **F4.5** As long as the final is running, the app accepts per person a ranking of all destinations of the final and at most one veto.
- **F4.6** When the final ends, the app determines the winner (B2, B3, B4) and takes it over as the destination of the weekend.
- **F4.7** The app keeps an extendable deadline per round that ends at 20:00: the default is the third day after the start, and for the tiebreak round and the runoff the next day; a follow-up round starts at the moment the previous one ends. If an extension comes after the deadline has passed, the app first closes the round (F4.14) and refuses the extension.
- **F4.8** The app shows nobody who voted how, not even the administrator; each person sees and changes only their own votes until the end of the round. Deliberate limits: with two people entitled to vote, the result minus one's own vote reveals the other's, and the administrator can sign in as another person through a new invitation link, which that person notices because all of their devices are signed out (F1.4).
- **F4.14** When the deadline passes or everyone entitled to vote has voted, the app closes the round, provided at least two have voted (F4.22).
- **F4.15** If nobody has voted by the time the deadline passes, then the app extends the deadline by its default duration.
- **F4.16** As long as a round is running, the app shows who has not voted yet, but no interim result; a person has voted once they have rated all destinations of the round or saved their ranking.
- **F4.17** If more than eight destinations would reach the final, then the app starts a tiebreak round (B5).
- **F4.18** If several destinations are tied for the lead in the final on points and, if the vetoes count (B3), on vetoes, then the app starts a runoff (B6).
- **F4.19** If the winner cannot be booked, then the app switches on the organizer's instruction to the next-ranked destination that has not been eliminated, ranked as in B4, and shows everyone the reason; if several are tied, it starts a runoff among them (B6). If no destination can move up, for example after a decision without a final (F4.21), it cancels the decision with a reason and treats the state like "no destination with a yes" (F4.21); a destination that cannot be booked takes part in no new preliminary round.
- **F4.20** When the organizer closes a round early, the app closes it immediately, provided at least two have voted (F4.22); missing votes count as abstentions, so an unrated destination counts neither as a yes nor as a rank.
- **F4.21** If only one destination has a yes after the preliminary round, then the app takes it over as the destination of the weekend without a final; if none has a yes, then it reports this to the organizer, who starts a new preliminary round or enters a destination.
- **F4.22** The app evaluates a round only from two ballots on, so that no result shows a single vote: it starts a round only with at least two people entitled to vote, and if exactly one person has voted when the deadline passes (F4.16), it extends the deadline by one day until 20:00. If fewer than two people entitled to vote remain during a round (D1), it cancels the round without a result and treats the state like "no destination with a yes" (F4.21).

### F5 — Responses

- **F5.1** As soon as the date of the weekend is set and until the weekend is closed, the app accepts the response Yes, No or Maybe per person and weekend, with an optional note.
- **F5.2** The app shows the responses of all participants and the count per response.
- **F5.3** If set for the weekend, the app takes over the answers to the fixed option when the date is fixed: Yes as a yes response, If needed as Maybe, No as No, and no answer stays open; by default everyone confirms again. If a different date is fixed after unfixing (F3.5), this also applies to responses given by hand, and the note stays; for the same date they stay. If a date is entered from outside after unfixing, all responses stay unchanged.

### F6 — Organization

- **F6.1** The app keeps flights, hotel and excursions per weekend.
- **F6.2** The app shows the program of the weekend by day and time; a hotel stay appears on the day of arrival and of departure.
- **F6.3** The app accepts tickets and confirmations as PDF, JPEG, PNG or WebP for flight, hotel and excursion and shows them to all participants.
- **F6.4** The app accepts a sign-up or withdrawal per person and excursion and shows who is attending.
- **F6.5** When an expense is recorded for an excursion, the app suggests the signed-up people as the people involved, all participants if nobody has signed up.
- **F6.6** The app also accepts personal documents for individual people for flight, hotel and excursion, such as boarding passes, in the formats of F6.3, one per person and program item that can be replaced; for an excursion only for signed-up people.
- **F6.7** The app shows a personal document only to the person concerned and to the organizers.
- **F6.8** From the day before a program item, the app shows its personal document at the top of the overview, for an excursion only while the person is signed up, and opens it at full size with one tap; if several are due, they are listed one below the other in order of time.
- **F6.9** The app opens every document of one's own from every view with at most two taps.
- **F6.10** As long as a document is open at full size, the app keeps the screen awake.
- **F6.11** The app shows the organizers for whom a personal document is still missing for a program item: for an excursion for the signed-up people, for flight and hotel for everyone who responded yes.
- **F6.12** In the archive, the app no longer accepts sign-ups or withdrawals for program items, new or changed program entries, or documents; they can still be viewed.

### F7 — Expenses

Recording:

- **F7.1** The app records an expense with title, amount, currency, category, date, payer and people involved; the defaults are Swiss francs, today's date and all participants as people involved.
- **F7.3** The app splits an expense evenly among the people involved (B8), with an own amount or percentage per person if needed.
- **F7.10** When the amount or percentage of a person is changed, the app adjusts the others so that the sum always equals the amount of the expense (B11).
- **F7.11** If several people have paid, the app accepts the amounts of the additional payers and assigns the rest to the first one.
- **F7.12** If the amounts of the additional payers exceed the expense, then the app shows the difference and does not save.
- **F7.13** The app records payments between two people with amount, from and to.
- **F7.14** The app offers the categories of the list (F7.22) and lets participants add their own, which apply only to this weekend and are stored as entered; a name that matches an existing category regardless of capitalization, umlauts included, is that category. The selection first shows the visible ones of the list, then hidden ones still used in the weekend, then the weekend's own in alphabetical order.
- **F7.18** The app accepts receipt photos for an expense and shows them with the expense.
- **F7.19** The app shows in the history who recorded, changed or deleted which expense, payment or rate and when, with old and new value for changes.

Foreign currency:

- **F7.5** The app accepts expenses in foreign currency and converts them to Swiss francs with one rate per currency and weekend (B7); as long as no rate is available, it marks the expense with "rate missing" and leaves it out of the balances.
- **F7.6** When a currency is used for the first time, the app stores the daily rate as the rate of the weekend, for an expense entered with a past date the rate of that date, for a date in the future today's rate, and records this in the history; a rate entered in the meantime stays. The app lets the organizer change it and also accepts the organizer's rate for currencies without a daily rate.
- **F7.7** When the rate of a currency is changed, the app converts all expenses of the weekend in this currency again.

Evaluating and settling:

- **F7.2** The app calculates who owes whom how much (B9, B10).
- **F7.15** The app shows the balance of each person together with their paid expenses, payments and the expenses they are involved in.
- **F7.16** The app shows the necessary settlement payments as a list to check off.
- **F7.8** When a settlement payment is checked off, the app books it as a payment and updates the balances, but only if its amount matches a settlement payment of the current settlement; otherwise it books nothing and shows the current settlement.
- **F7.20** If the same settlement payment is checked off on several devices or the settlement has changed since loading, then the app books it at most once and shows the current settlement.
- **F7.9** The app shows the total expenses of the weekend, broken down by person and by category; categories that differ only in capitalization form one line, and expenses without a category form a line "No category", so that the lines add up to the total.
- **F7.21** If an expense of the weekend has "rate missing", then the app refuses to close the weekend (F2.6) and names the expenses without a rate.
- **F7.22** The app keeps a list of categories for all weekends that only the administrator maintains: add, rename, reorder, hide and remove. On a new installation the list starts with Transport, Groceries, Restaurants, Entertainment and Lodging, while an installation that already has weekends keeps its list; the devices see every change at the next sync.
  - Renaming applies to all existing expenses, including in the archive and without a history entry; an expense that arrives later with the old name gets the new one, and a weekend's own category (F7.14) with the new name merges into the category of the list.
  - A category used by expenses can only be hidden: it is no longer offered for new expenses, while existing expenses and the totals by category (F7.9) keep it. A hidden one can be shown again, and an unused one can be removed.
  - A name of the list counts as the same regardless of capitalization, umlauts included, and is stored as written in the list.
  - A new expense suggests the category that started out as "Restaurants", an expense for an excursion (F6.5) the one that started out as "Entertainment", both under their current name; if it is hidden or removed, the first visible one of the list.
- **F7.17** The app outputs the settlement as a PDF and as an Excel file, with the amounts paid and the shares per expense and person, the balances and the settlement payments; in the Excel file, the thousands and decimal separators follow the reader's locale.

### F8 — Photos

- **F8.1** The app accepts photos of a weekend in the original and shows them to all participants.
- **F8.2** If an uploaded file is not a photo, such as a video, then the app refuses it with a reason.
- **F8.3** The app offers every photo in the original for download.
- **F8.4** The app also displays photos in the iPhone format HEIC on all devices.
- **F8.5** The app accepts photos only from the first day of the weekend on, and still in the archive.
- **F8.6** The app lets the person who uploaded a photo and the organizers delete it; it disappears for everyone.
- **F8.7** While a photo is uploading, the app shows the progress; if someone selects several, it uploads them one after the other.

### F9 — Sharing

- **F9.1** The app creates a ready-made text with a link for a piece of news, for sharing in the group chat.

### F10 — Offline

- **F10.1** As long as there is no reception, the app shows info, program, documents and expenses in the state last loaded.
- **F10.2** As long as there is no reception, the app accepts expenses including a receipt photo and marks them as not yet transferred.
- **F10.3** When reception returns, the app transfers the open entries without losing one or creating a duplicate; if a replaced link (F1.4) or another device (F1.6) has signed out the device in the meantime, the device keeps them until the same person signs in again. It transfers the entries in the order they were made and, if the server fails several times in a row, says so and keeps them. "Sign out on this device" requires reception and, after a warning that names the entries not yet transferred and the refused ones (F10.8), deletes the state on the device including these entries, as does the sign-in of another person.
- **F10.4** As long as there is no reception, the app marks all other inputs as unavailable.
- **F10.5** If the same expense was changed on two devices, then the change transferred last applies, the app reports this to the other person, and the overwritten state remains in the history (F7.19).
- **F10.6** If no rate is available yet for a foreign currency while offline, then the app accepts the expense and converts it as soon as the rate is known.
- **F10.7** As soon as there is reception, the app downloads all shared documents of the weekend and one's own personal documents to the device in advance.
- **F10.8** If the server refuses a transferred entry, for example because the weekend has been closed in the meantime, then the app shows it with reason and content until the person discards it.
- **F10.9** If an expense or payment has been deleted in the meantime, then the app refuses a change to it transferred later (F10.8) instead of creating it again.
- **F10.10** When an expense changes while it is open in the form on a device, the app points this out there with the name of the person behind the most recent change made by someone else, and on saving reports an overwrite according to F10.5.
- **F10.11** As long as there is no reception, the app says in the destination finding, which it does not keep on the device, that it requires reception instead of showing an empty view, and loads it as soon as reception returns.

### F11 — AI integration

- **F11.1** The app provides all functions of the UI also through a documented interface (API), with the same permissions and checks.
- **F11.2** The app provides an MCP server through which an AI can read and edit weekends.
- **F11.3** The app issues a separate key per AI that acts on behalf of the person who creates it and either only reads or reads and writes; it checks the permissions per person, so that a key may never do more than its person.
- **F11.4** When a key is deleted, by hand or by replacing the invitation link of its person (F1.4), the app immediately blocks it for API and MCP.
- **F11.5** The app also accepts the shortlist through API and MCP and, like a pasted answer, shows it first in the preview (F4.10).
- **F11.6** The app marks in the history (F7.19, F3.5) every change recorded there that came through a key.
- **F11.7** When a person's administrator flag is withdrawn, the app deletes their keys and immediately blocks them for API and MCP.

### F12 — Language

- **F12.1** When the app starts on a device without a chosen language, it shows the UI in German if the browser prefers a variant of German, otherwise in English.
- **F12.2** When a person switches the language, the app shows the UI in it at once, without reloading, and keeps the choice on the device.
- **F12.3** The app writes dates, times, amounts and counts following the rules of the language shown. Typed numbers are read in both notations: in English a comma groups only in threes (1,500), any other comma is a decimal point (12,50).
- **F12.4** The app creates the export of the settlement (F7.17), the template for the AI (F4.9) and the text for sharing (F9.1) in the language of the UI or the API request that asks for them.

## State models

### Weekend

```mermaid
stateDiagram-v2
    [*] --> DatePoll: weekend created
    [*] --> Responses: weekend created with a date
    DatePoll --> Responses: date fixed or entered
    Responses --> DatePoll: date unfixed
    DestinationFinding --> DatePoll: date unfixed, destination finding outside
    DestinationFinding --> Responses: a participant lacks a response, destination finding outside
    Responses --> DestinationFinding: shortlist taken over, or every response in with the destination finding outside
    Responses --> Organization: destination entered directly
    DestinationFinding --> Organization: winner determined or destination entered
    Organization --> Underway: first day
    Responses --> Underway: first day without a destination
    DestinationFinding --> Underway: first day without a destination
    Underway --> Settlement: last day over
    Settlement --> Archive: weekend closed
    Archive --> [*]
```

### Destination finding

```mermaid
stateDiagram-v2
    [*] --> Shortlist: destinations taken over
    Shortlist --> PreliminaryRound: preliminary round started
    PreliminaryRound --> Decided: only one destination with a yes
    PreliminaryRound --> PreliminaryRound: no destination with a yes, organizer starts a new preliminary round
    PreliminaryRound --> Final: at most eight finalists
    PreliminaryRound --> TiebreakRound: more than eight finalists
    TiebreakRound --> Final: votes or lots
    Final --> Decided: one winner
    Final --> Runoff: tie on points and vetoes
    Runoff --> Decided: votes or lots
    Decided --> Decided: cannot be booked, next destination moves up
    Decided --> Runoff: cannot be booked, several destinations tied to move up
    Decided --> PreliminaryRound: cannot be booked, none to move up, decision canceled, organizer starts a new preliminary round or enters a destination
    note right of Final
        Any running round with fewer than two people entitled to vote is canceled
        and then treated like no destination with a yes (F4.22).
    end note
```

## UI concept

The UI uses the building blocks of the shared design system of the apps with the accent color amber and its own title image. The clickable [UI draft](02-spec-ui.html) shows how it looks; the draft is binding, its sample data is not. The bar at the top belongs to the draft and switches device, step, role, connection, access, special case and color scheme.

| View | Content | Requirements |
| --- | --- | --- |
| No access | neutral start page, sign-in through the link or with a sign-in code | F1.1, F1.2, F1.3, F1.5 |
| Overview | countdown, own documents that are due, six steps, "Up next" with those missing and sharing, next program items, own balance | F2.5, F6.8, F9.1 |
| Planning, Date | poll, fixing, unfixing, "outside" variant | F3, F2.4 |
| Planning, Responses | own response with note, everyone's responses, entering on behalf of others | F5 |
| Planning, Destination: Shortlist | template, pasting the AI's answer, preview, images | F4.1, F4.9–F4.13 |
| Planning, Destination: All destinations | cards with filters and order, details with browsing; main view until the preliminary round, then through "All destinations" | F4.2, F4.24–F4.26 |
| Planning, Destination: Rounds | swiping in the preliminary round, ranking and veto in the final, choice in the tiebreak round and runoff | F4.2, F4.3, F4.27, F4.5, F4.16–F4.18 |
| Planning, Destination: Result | winner, points and vetoes, switching to the next destination, "No destination got a yes" | F4.6, F4.8, F4.19, F4.21 |
| Program | entries per day, detail with documents and sign-up or withdrawal | F6, F6.12 |
| Documents | own and shared documents, display at full size | F6.3, F6.6–F6.11 |
| Expenses | balances, expenses with history, settling up and costs, forms for expense and payment | F7, F10.2 |
| Photos | grid, single view, original for download | F8 |
| Weekends | current and archived weekends, new weekend | F2.3, F2.7, F2.8, F2.11 |
| Choose weekend | switcher in the title bar or sidebar | F2.9 |
| Manage | weekend and participants, people and links, categories, exchange rates, workflow, AI access, backup warning | F1.4, F2.1, F2.4, F5.3, F7.7, F7.22, F11.3, F11.4, F11.7, N2b |
| More | phone only: photos, weekends, manage, color scheme, install, language, devices, sign out | N7, F12.2 |
| Signed-in devices | own devices, sign out the others one by one | F1.6 |
| Offline | notice, "not yet transferred", number of open entries, message after the transfer, hint in the destination finding | F10.2, F10.3, F10.11 |

The six steps of the overview are called Date, Responses, Destination, Trip, Weekend and Settlement; Trip stands for the state Organization, Weekend for Underway, and the archive follows after them.

The design values that make a requirement testable, such as widths, colors and formats, are listed in the draft under "Design rules"; tests name these rules by their requirement.

## Quality requirements

- **N1** The app takes a further module, such as tasks and things to bring, without rebuilding existing modules or converting their data.
- **N2** The app backs up its data daily on the server and keeps the backups for 14 days.
- **N2a** The app provides the daily backup for a copy outside the server.
- **N2b** If the last backup is older than two days, none exists or its state cannot be queried, then the app warns the administrator in the Manage view.
- **N3** Search engines index no page of the app.
- **N4** The app offers all functions on the phone; every button of a dialog lies entirely within the window, even with four buttons in the footer.
- **N5** The app runs in the current versions of Safari on iPhone, iPad and Mac and of Chrome, Edge and Firefox on Android, Windows and Mac, in portrait and landscape from a width of 320 px; no view and no dialog is wider than the window.
- **N6** From a width of 768 px, the app uses the space with a sidebar, and from 1024 px with multi-column views.
- **N7** The app can be installed like an app on iPhone, iPad, Android, Mac and Windows and then starts without a browser bar.
- **N8** When someone answers, votes or scrolls, the app shifts no other element of the view.
- **N9** The app removes files that no content refers to anymore, for example after a photo or document is deleted, from the server within an hour at the latest.
- **N10** While the app delivers the original of a photo or a document, it keeps answering other requests, and its memory does not grow by the size of the file.
- **N11** The app keeps a page opened before a new version was rolled out usable afterwards, also when uploading a HEIC photo and in the PDF viewer. Without an upload in progress, an open form or typed text, it loads the new version by itself, at the latest when the page becomes visible again or reception returns. With "Reload app", it loads the new version the first time if the server answers, even if the check for a new version fails; if the server does not answer, it says that this requires reception.

## Scope

- The app does not search for destinations and does not check flights or prices (A6).
- The app stores no videos (F8.2).
- Weekends before 2027 are not entered retroactively.
- The app books and pays nothing; settlement payments happen outside it, for example with Twint.
- The app does not hand out tasks or things to bring (N1 keeps the way open for this).
- The app sends neither e-mails nor push notifications to the phone; news goes through the group chat (F9.1).
