# Flows: build order

**Status:** Plan. **Features:** [features.md](features.md). **Design:** [architecture.md](architecture.md).

The build is in this worktree. Each slice is one or more local commits, leaves the app
usable, and is behind the flag `flows` where the user can see it. The draft is only a
source to copy from. Nothing is merged from its branch.

## Rules for each slice

- Affected tests, `biome check`, and the type check. `main` has 62 type errors, and a slice adds none.
- `neo-standards check` for the change. When it is refused for this worktree, go on and say so.
- Tests use small invented code. No name, title, text or code from a private PR is in a file, a test or a commit message.
- No real AI run before slice 13, and there only with Daniel's yes.
- For a check in the browser, use an invented PR with a false agent that gives saved answers. A private saved result can be used too. A script outside the repo changes it to the new form.
- "Browser check" means: 1280 and 1728 pixels, dark and light, Agent panel docked, floating and hidden, inline and side by side, with the mouse and with the keys.
- The feature list is the reference. When a slice shows that a criterion is wrong, change the list in the same commit.

## Overview

| # | Slice | Depends on | Can run beside |
| --- | --- | --- | --- |
| 1 | The config keeps unknown prompt slots | - | 2, 3 |
| 2 | Split the diff, with no change for Code | - | 1 |
| 3 | The diff can show parts of a file | 2 | 1, 4a |
| 4a | Make flows: the server | 1 | 3 |
| 4b | Read flows: the view | 3, and the types of 4a | 5 |
| 5 | Links from the code | 4a | 4b |
| 6 | Cards and linked lines | 4b, 5 | 11a |
| 7 | Previews | 6 | 9, 11a |
| 8 | Tests and implementations | 7 | 9 |
| 9 | Graph | 6 | 7, 8, 11a |
| 10 | Other important changes | 8, 9 | 11a |
| 11a | Rebuild and marks: the server | 4a | 6 to 10 |
| 11b | Rebuild and marks: the view | 10, 11a | - |
| 12 | Limits and failed parts | 8, 11b | - |
| 13 | Release | all | - |

Two slices that run beside each other do not change the same files. These files have one owner
at a time: `main.tsx`, `routes.ts`, `FlowsPage.tsx`, `StepPage.tsx`, `build/build.ts`.

## Slice 1. The config keeps unknown prompt slots

**Scope:** An unknown slot in `prompts` of `config.json` is accepted, ignored and kept when the
file is written. Today it stops the app. The new slot of the file titles has the same fault on
`main`.

**Files:** `src/adapters/config/schema.ts`, `loader.ts` and their tests, a note in ADR 0006.

**Completes:** M2.

**Checks:** A config with a future slot loads. After a change of another setting, the slot is
still in the file. An invalid preset name of a known slot still gives an error.

## Slice 2. Split the diff, with no change for Code

**Scope:** `DiffView.tsx` becomes the parts of architecture section 6. The props for comments
become one object. No new behaviour.

**Files:** new `ui/diff/`, `ui/components/DiffView.tsx` and its test, and `main.tsx`. Nothing else
imports the diff.

**Completes:** no feature. It protects C1.2.

**Checks, as proof that Code does not change:**

1. `DiffView.test.tsx` passes. Only import paths change in it.
2. The HTML of the old and the new version is equal for the set of invented diffs in architecture section 6. The script is not committed. Its result is in the report.
3. Screenshots of the Code tab before and after are equal.
4. The time to draw a diff with 2,000 lines is not longer than before.

## Slice 3. The diff can show parts of a file

**Scope:** The table takes parts of a full diff, a `decorate` function, and titles between
parts. The small shared parts move: `summary-texts.ts`, `ViewedCheckbox`, `ImportanceCircle`,
`preview-card`, and a `FileSummary` that Flows can use.

**Files:** `ui/diff/`, `src/shared/diff-context.ts` and its test, `importance.ts` (only the text
schema), `ui/components/FileSummary.tsx`, `ChangedFiles.tsx`, `ViewedCheckbox.tsx`,
`ImportanceCircle.tsx`, `ui/components/ui/preview-card.tsx`, `app.css`.

**Completes:** no feature alone. It is the base of D1 to D6.

**Checks:** The three proofs of slice 2 again. New tests: parts and gaps are the full file in
order, a line in an opened gap has the same comment position as in the full diff, and an
unchanged line outside the diff has only a tag. The position is compared for GitLab and for
GitHub.

## Slice 4. Make flows and read them

At the end of 4a and 4b, a user with the flag on can create flows for any PR, follow them,
comment, mark steps and finish. All arrows are dotted, and there are no cards yet.

Start with one commit for the types that both halves need: `flows/schema.ts`,
`flows/step-lines.ts`, and the types of the routes.

### 4a. The server

**Scope:** The flag, the prompt slot, the job, the calls for steps, plan, flows, gaps and
texts, coverage, storage, routes, and the marks with the file rule. `analyse` gives `none`.

**Files:** new `flows/` without `flows/code/`, `src/shared/feature-flags.ts`,
`src/adapters/prompts/defaults.ts`, `paths.ts`, `server.ts` (stop), `routes.ts` (mount, and stop
in a sync), `index.ts`.

**Completes:** the server part of C1 to C5, F3.2 to F3.4, F4, S1, S2, S3.4, V1, V2.1 to V2.4, M1.1 to M1.3, M1.5, X1, X6.

**Checks:** The moved tests of the pipeline. New tests: start and join, stop during each kind
of work, watch after a reload, a mark during the build, a sync during the build, Retry asks only
for the failed parts, no route without the flag or the token, and a broken `flows.json`.
After Stop and after the end of the CLI, no process of the build is left.

### 4b. The view

**Scope:** The third view, the pages for create, build and failure, the tabs, stops, place row,
step with texts and diff, comments and tags, counters, keys, and the saved place. `place.ts` has
both kinds of tab from the start. The store of `pointing.ts` is made for each visit from the
start, with only `over`.

**Files:** new `ui/flows/` without cards, lists, previews and graph; `main.tsx`, `MrHeader.tsx`,
`SettingsPanel.tsx`, `app.css`.

**Completes:** C1 to C5, F1, F2, F3.2 to F3.4, F4, F6, F9.1, S1 to S4 without S4.2, D1 to D5, D7, N1 and N2 without the graph, N4 to N7, V1, V2.1 to V2.4, I1, I2.1, I2.2, I3, M1.1 to M1.3, X1, X6.

**Checks:** Tests of `place.ts` and of the view with one invented result. A browser check with a
false agent that is slow, so that parts arrive one after the other. Comments: the position from
Flows is equal to the one from Code. Nothing is sent to a real host.

## Slice 5. Links from the code

**Scope:** The second process, its limits, the links, the implementations and the run order. The
build uses them: solid arrows, the check of the order, and better input for the flows. The page
has a note when there is no analysis.

**Files:** new `flows/code/`, `src/index.tsx` (hidden command), `package.json`, `bun.lock`,
`scripts/build.ts` if the build needs it, `build/build.ts`, `trace.ts`, `links.ts`, new
`licences/typescript/` with the two files of TypeScript.

**Completes:** F3.1, F3.5, F5, X3, X4.

**Checks:** The moved tests of the analysis. The process is stopped at each limit, and the build
goes on. In the compiled app, with no network: the analysis works on an invented repo, the
repo is unchanged, and no process is left. Report the size of the app. The aim is at most
96 MB. Other commands start at most 0.05 seconds later.

## Slice 6. Cards and linked lines

**Scope:** The two sides, the cards with their borders and checkbox, the marked lines, the label
and the name as buttons, the list, the glow and the scroll of the column. `pointing.ts` gets
all its sources and the list.

**Files:** `ui/flows/`: `pointing.ts`, `LinkedSteps.tsx`, `LinkedLine.tsx`, `LinkList.tsx`,
`link-lines.ts`, `reading-order.ts`, `model.ts`, `StepPage.tsx`, `StepDiff.tsx`, `parts.tsx`,
and `app.css`.

**Completes:** K1 to K5, L1 to L5, N3.

**Checks:** The moved tests of cards and lines. A browser check with: one name with one step, one
name with several, two names on one line, a drag over a name, a long line, and a card out of
sight. No label covers code.

## Slice 7. Previews

**Scope:** One preview for cards, names, labels and options, its place, its times and the dark
layer.

**Files:** `ui/flows/`: `pointing.ts`, `preview-spot.ts`, `Preview.tsx`, `FlowsPage.tsx`,
and `app.css`.

**Completes:** P1 to P5.

**Checks:** The table of architecture section 13: each source times each way to move. Tests of
the place, also with a list: under it, above the line, and beside it. A browser check of the
two last fixes of the draft, with the invented version of his case: one name with two callers.
Daniel must judge the feeling of the 500 ms.

## Slice 8. Tests and implementations

**Scope:** The tests under their code, the test links of the AI with two answers, the
implementations of type members in the step and in the preview.

**Files:** `flows/build/tests.ts`, `build/build.ts`, `ui/flows/StepPage.tsx`, `StepDiff.tsx`,
`MemberCode.tsx`, `member-code.ts`, `Preview.tsx`, `model.ts`.

**Completes:** C4.6, S4.2, K6, D6, P6.

**Checks:** The moved tests. New tests: a test link that comes late changes no number of a code
step, and code is not there two times. A browser check of an interface with a short-form member.

## Slice 9. Graph

**Scope:** The graph in place of the code.

**Files:** `ui/flows/`: `FlowGraph.tsx`, `flow-graph.ts`, `graph-layout.ts`, `PlaceBar.tsx`,
`FlowsPage.tsx`, and `package.json` (`dagre-d3-es` as a direct dependency, at the version of
Mermaid).

**Completes:** G1 to G5, and the graph button of N1.

**Checks:** The moved tests. Pictures of graphs with 2, 12 and 26 steps, with a cycle, and with a
flow that comes back to a step. An open comment is still there after the change to the graph and
back. A screen reader reads the nodes.

This slice and slice 7 both change `FlowsPage.tsx`. When they run beside each other, slice 7
owns the file, and slice 9 adds its two lines after it.

## Slice 10. Other important changes

**Scope:** The last tab, its states, its fold, the count of changes that are only in Code, and
the case with no flows. There is no graph for it.

**Files:** `ui/flows/`: new `important-list.ts`, `FlowTabs.tsx`, `PlaceBar.tsx`, `FlowsPage.tsx`,
`FlowsView.tsx`, `place.ts`.

**Completes:** F7, F8, F9.2, G6, I2.3.

**Checks:** Tests of the pure function: reachable through one card, through a chain, through a
test and not at all; Critical before High; a changed score with the step open; "Other changes"
with a high score. Tests of the view: scores that wait, fail and become ready; no such step; no
flow at all; Next from the last flow. With the newest private result, the list has 5 steps
first and 24 in the fold.

## Slice 11. Rebuild and marks

**11a, the server:** copy the marks to the new steps, keep the last scores at a sync, do the sync
before a rebuild, and say when the prompt changed.
**Files:** `flows/viewed.ts`, `job.ts`, `store.ts`, `route.ts`, `setup.ts` (one call in `syncReview`).

**11b, the view:** the row "Out of date", Rebuild, the old flows during the build, and the
read-only state.
**Files:** `FlowsView.tsx`, `use-flows.ts`, `StepDiff.tsx`.

**Completes:** C6, C7, V2.5, V3, M1.4.

**Checks:** Tests with a real temporary git repo: a rebase with the same code, one changed line, a
renamed file, a step that is split, two steps that are joined, and old commits that are gone.
A failed rebuild keeps the old flows and their marks. A comment draft keeps its text.

## Slice 12. Limits and failed parts

**Scope:** All limits of X5, steps without AI, and the notes for failed parts with Retry.

**Files:** `flows/build/input.ts`, `steps.ts`, `plan.ts`, `tests.ts`, `coverage.ts`,
`ui/flows/FlowsView.tsx`, `StepPage.tsx`, `parts.tsx`.

**Completes:** S5, X2, X5.

**Checks:** A PR over each limit gives a complete result. No message is over its limit. The view
with 500 steps: a move to the next step takes less than 100 ms. Each kind of call fails one time.

Until this slice, a very large PR can fail. The flag is off, so this is only for testers.

## Slice 13. Release

**Scope:**

1. Check the full feature list one time in the compiled app.
2. With Daniel's yes: real AI runs (open question 2). Measure X7. Repair the prompt when needed.
3. Update `CONTEXT.md`, `README.md`, `specs/review/interactive-review.md`, and set the two ADRs to Accepted.
4. `scripts/release.ts` adds the licence and the notices of TypeScript to the release. Today the release has only the app.
5. Release notes: the new view and its flag, the size of the app, and the limit for older versions (M2.2).
6. Delete nothing in the worktree of the draft. Daniel decides when it can go.

**Completes:** X7, and all others again.

**Checks:** The full test suite. The release build has at most 96 MB. `minify` would save about
12 MB, but only `--version` and the analysis were tested with it. Leave it out of this release.

The release itself needs Daniel's approval, as always.

## What each open question changes

| Question | If he does not agree with the recommendation |
| --- | --- |
| 1. Numbers of steps | Slice 4a gets the layers call, a layer in the schema, and layers in the prompt. Decide before slice 4. |
| 2. Real AI runs | Slice 13 goes without them. The build is then not proved with Claude. |
| 3. Other languages | A new slice after 8: links from the AI, with their own look. |
| 4. On or off | One value in `feature-flags.ts`. |
| 5. Older versions | Slice 1 goes out in its own release first. |

## Largest risks, and where they show

| Risk | Slice |
| --- | --- |
| The split of the diff changes the Code tab | 2 |
| The build does not work well with Claude or OMP | 13. An earlier run after slice 5 would show it sooner. |
| The analysis reaches 4 GB in a large repo | 5 |
| The dark layer made with styles does not look good | 7 |
| The list of important changes is long on other PRs | 10, 13 |
