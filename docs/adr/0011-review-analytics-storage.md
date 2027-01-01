# ADR 0011: Review analytics in one SQLite file, written in the background

- **Status:** Accepted
- **Date:** 2027-01-01
- **Scope:** `mole-tools review`, feature flag `analytics`

## Context

We want to know if Flows is a better way to review than Layers and Files. This needs events
from many reviews over months. All other data of a review is in the folder of its merge
request, and each open review is its own process.

A review must never break or wait because of analytics.

## Decision

1. All events are in one file, `~/.config/mole-tools/analytics/analytics.db`, with `bun:sqlite`. Only the user can read it. A run from source uses `analytics-dev.db`.
2. There is one flat table for each family of events. `events.ts` has all events and fields, and the tables are made from it.
3. A new version only adds tables and empty columns. An older version can still write.
4. The `Recorder` keeps events in memory and saves them once each second. It waits at most 50 ms for another process, and then tries again later. When the file cannot be opened, it turns itself off for this run.
5. An event gets its ID and time when it happens, and its row when it is saved. So the row can ask about earlier events, and a second try never makes a second row.
6. The server writes events about results. The browser only tells what was on the screen, and the server adds size and importance.
7. A second process of the app reads the file for the dashboard, and copies or deletes events. It is a hidden command, as in ADR 0009. It answers with the facts of each pull request, and the page groups and compares them.
8. `mode` says which main view was open. A view inside of it, such as the two views of Flows, is a field of its own. So a new experiment adds a field and breaks no older question.
9. One action is one row, also for a step that several flows share. The row has the flow that the user read, or the group, and never a list of flows.
10. Nothing is sent to another computer. The file has no code, no text of messages or comments, and no names of people.

## Alternatives considered

| Alternative | Rejected because |
|---|---|
| NDJSON in each review folder | Each question about all reviews must read all folders. |
| One table with a JSON field | Nothing checks the fields, and queries are hard to read. |
| One table for each event | 28 tables, and each question needs many of them. |
| A service for analytics | The data is private, and it needs a new dependency. |
| Reading in the review server | A question about 200,000 events takes more than half a second, and the review would stand still. |

## Consequences

- Each change of a filter starts a process. With 200,000 events it takes about 0.6 seconds, and no other request waits.
- A crash can lose the events of the last second, and up to 15 seconds of time.
- When the file is busy for long, the oldest events are dropped after 1,000. The log says how many.
- A field can never be renamed or removed. A wrong field needs a new one.
- SQLite puts two more files beside the database, so a copy needs all three.
