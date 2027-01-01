# Flows: architecture

**Status:** Implemented. Approved on 2026-12-31. **Features:** [features.md](features.md). **Build order:** [plan.md](plan.md).

IDs such as `P5.2` are criteria in the feature list. "The draft" is commit `39eead7` of the
Flows prototype.

## 1. The design on one page

1. **The build is a job of the review server.** It makes many small calls to the agent. The app checks each answer, and joins the parts. The browser only watches.
2. **There is one form of the data.** The live build, the saved file and the screen use the same type. A step gets its ID one time.
3. **The code analysis is a second process of the same app.** It gets the lines of the steps, and gives links. It can fail without a failed build.
4. **The diff is split in a header and a table.** Code and Flows put the same two parts together in their own way. There is no Flows mode in the diff.
5. **The screen has two small models.** One says which step is open and how the user got there. One says what the pointer is on. Each move to a step makes a new, empty pointer model. So nothing of the last step can stay.
6. **All other things on the screen are calculated:** the dark layer, the glow, the strong lines, the last tab, the counters and the borders.

## 2. Review of the draft

### 2.1 What is good

The draft proved the product. Most of its pure code is good, has tests with invented data,
and can move with small changes.

| Draft code | What to do |
| --- | --- |
| `links/typescript-graph.ts`, `links/step-links.ts`, `links/edges.ts`, `links/lib-files.ts` | Move. It works in the compiled app. |
| `ai/rules.ts` and the default prompt | Move, without the layers. The words are the result of about 30 real runs. |
| `ai/steps.ts`, `ai/flows.ts`, `ai/tests.ts`, `ai/input.ts`, `ai/order.ts` | Move the logic. Change the IDs, the limits and the place of the TypeScript part. |
| `sample/build-flows.ts` | Move the coverage rules. Remove the form with "keys" and the layers. |
| `flow-graph.ts`, `graph-layout.ts`, `reading-order.ts` | Move. |
| `step-lines.ts`, `member-code.ts` | Move. The first one must be code that the server can use too. |
| `navigation.ts` | Keep the rules and the tests. Change the type of a place (section 7). |
| `preview-spot.ts` | Keep the idea. The rule for the list is new (P3.3). |
| `link-lines.ts`, `MemberCode.tsx`, `FlowTabs.tsx`, `PlaceBar.tsx`, `parts.tsx`, `FlowGraph.tsx` | Move with small changes. |
| `summary-texts.ts`, `ViewedCheckbox.tsx`, `ImportanceCircle.tsx`, `preview-card.tsx` | Move as they are. They have two users: Code and Flows. |
| The styles in `app.css` | Move. |

### 2.2 What to write again, and why

**What the pointer is on.** This grew in five rounds: card, line, name, option, preview.
Now six parts hold a piece of the same truth:

- `link-focus.ts` has `pointed`, `open` and `viewOwner`.
- Each card has its own preview root, its own place, and a flag for "appeared under the pointer".
- `LinkPopups.tsx` has the list, the preview, a timer, and a copy of its own state in a ref. There is one for each file.
- `StepPage.tsx` sets the focus again after each move.
- `FlowsPage.tsx` keeps the last place of the pointer.
- `PaneShade.tsx` listens to `viewOwner`, and finds the strong lines in the page with a CSS selector.

The dark layer that stays after a press comes from this. `viewOwner` is a second record of
"a preview is open". Each owner must remove its own record. A card that disappears after a
press does not get a close event, so its record stays. *This is my reading of the code. The
worker on the two last fixes must confirm it with a failing test.* A reset at the right
place would repair it. But the next new owner would have the same fault.

**`DiffView`.** It had 2,403 lines on `main`, and the draft adds 561 and removes 350. It got
ten more props, and the flag `embedded` with six effects on the header, the layout and
Markdown. The draft also found a good idea: each line has one place in the full diff, and
that place decides if it can have a comment. But the idea is inside a component with
about 50 props.

**The pipeline.** It is a script with good parts, and it has these faults:

- It imports from the UI (`stepFiles`, `flowStops`).
- A step has a key, then an ID, and then a key again. `codeLinksOf` finds the way back by the *title* of the step. Two steps with the same title can be confused.
- The full rule for coverage runs three times, with false layers and an empty build ID.
- The code analysis runs two times: in the script itself, and then again as a process, to make the saved file.
- It cannot stop, has no progress, and gives nothing before the end.
- It works only with Codex, because it counts the tokens of Codex.
- The plan and the test links send all product code in one message, with no limit. The largest message was 729 KB. A message is an argument of a process, and macOS refuses about 1 MB for all arguments together.

**Layers without a user.** Layers is gone from the screen. But the schema, the prompt, an
AI call, a placement rule and a check still make them. Their only use is the first
number in `3.12`.

**Code for links that do not exist any more.** The AI writes no call links now. But about
80 lines in `link-preview.ts` guess the best line for such a link. Cards, the graph and
the labels have a look for it too.

**Two requests for one mark.** The browser sends the mark of the step, and then decides
which files to mark and sends them. When the first request fails, the step stays marked
on the screen, and the file too.

**One large context.** Each part of the view reads one object with 12 fields. A new viewed
mark makes a new model of all steps and draws all of them.

**Test states in the real code.** `use-flows.ts` and `FlowsView.tsx` have false states and a
false build for the prototype.

### 2.3 Not used again

`prototypes/`, `flows-route.ts`, `link-focus.ts`, `PaneShade.tsx`, `LinkPopups.tsx`,
`context.ts`, the option `onlySavedImportance`, and the status `none` of the importance.

## 3. Modules

```text
src/features/review/flows/          server, and pure code for both sides
  schema.ts           the types of the saved file. No file access.
  step-lines.ts       lines, ranges, and the parts of a diff that a step has
  links.ts            decides the arrows and the gaps, and which code a test belongs to
  coverage.ts         each changed line in exactly one step
  store.ts            reads and writes the flows folder
  job.ts              the one running build: start, join, watch, stop, retry
  viewed.ts           the file rule, and the marks after a rebuild
  run-order.ts        which of two lines runs first, from the blocks of the analysis
  route.ts            the HTTP surface
  build/
    build.ts          the order of the work, and the parts that it gives
    ask.ts            what a question to the agent has
    call.ts           one call: send, check, correct once
    limits.ts         each limit, one time
    input.ts          which files and steps go in one call
    message.ts        the code in a message, and less of it when it is too large
    rules.ts          the fixed text of each kind of call
    steps.ts  plan.ts  trace.ts  check.ts  tests.ts  texts.ts
  code/
    process.ts        starts the second process, with its limits
    main.ts           what the second process does
    typescript-graph.ts  step-links.ts  code-blocks.ts  lib-files.ts

src/features/review/ui/diff/        the shared diff (section 6)
src/features/review/ui/flows/       the view
  use-flows.ts        loads, watches, and sends marks
  model.ts            what the screen shows, from the data
  important-list.ts   the last tab
  place.ts            the open step and the history
  use-place.ts        the place, together with the last tab
  use-hidden-tabs.ts  which flow tabs do not fit
  groups.ts           Grouped flows: which flows are a group, the order of its steps, its branches
  path-layout.ts      the columns of a path, in two sizes
  step-contexts.ts    what each flow of a group does at a step
  graph-view.ts       if the user wants the graph, and its open folds
  pointing.ts         what the pointer or the keyboard is on
  preview-spot.ts     where a preview goes
  flow-graph.ts  graph-layout.ts  reading-order.ts  member-code.ts  link-lines.ts
  FlowsView.tsx  FlowsPage.tsx  FlowTabs.tsx  PlaceBar.tsx  StepPage.tsx
  StepDiff.tsx  LinkedSteps.tsx  LinkedLine.tsx  LinkList.tsx  Preview.tsx
  FlowGraph.tsx  StepTests.tsx  MemberCode.tsx  CodeLines.tsx  NoFlows.tsx  parts.tsx
  RowStep.tsx         one step in the top row
  FlowsRow.tsx  FlowPath.tsx  StepContexts.tsx    only with Grouped flows
  step-code.ts        the lines that a card shows
  side-columns.ts     the widths of the two sides
  use-arrival.ts      scrolls to the link, the test or the old place, one time for each visit
```

Rules:

- `ui/` can import from `flows/schema.ts`, `step-lines.ts` and `links.ts`. The server never imports from `ui/`.
- Only `flows/code/` imports `typescript`. Only `code/main.ts` starts it.
- Only `store.ts` touches the flows folder.
- A test checks the first two rules by reading the imports. They keep the compiler out of the page.

**Existing parts that Flows uses:** `ReviewAgent` and its adapters, `runAgentFileAttempt`,
the prompt store and its settings page, `agentForSlot`, `FeatureFlagStore`, `ReviewStore`
(only for `viewedFiles`), `sseResponse`, `/api/file`, the drafts, tags and discussions, the
importance scores and their dialog, `FileSummary`, `ProgressBar`, `Tabs`, `DropdownMenu`,
`Tooltip`, `useSplitterResize`, and the sync of the review.

`routes.ts` has 3,959 lines. Flows adds only its mount there, like the prototype did:
`createFlowsRoute(...)`, and a call to stop the job in a sync.

## 4. Data and generation

### 4.1 One form of the data

```ts
interface FlowsContent {
  steps: FlowStep[];            // id, title, texts?, ranges, files, source
  links: StepLink[];            // from, to, kind, proof | aiLine
  outsideUses: OutsideUse[];
  implementations: Implementation[];
  flows: Flow[];                // id, name, stops with note and way
  leftOutFlows: LeftOutFlow[];
  viewed: Record<StepId, string>; // when
  notes: BuildNotes;            // analysis result, failed parts, removed links
}

interface FlowsFile extends FlowsContent {
  version: 1;
  buildId: string;
  builtAt: string;
  revision: { headSha: string; mergeBaseSha: string };
  prompt: { preset: string; version: number };
  agent: { agent: string; model: string | null; effort: string | null };
}
```

- **A step gets its ID directly after the coverage check.** All later calls, links and flows use this ID. There is no second key, and no way back by title.
- There is no schema for "what the agent writes" as a whole. Each kind of call has its own small schema.
- `proof` or `aiLine` is set, never both: `{ source: "code"; proof } | { source: "ai"; line: CodePlace | null }`.
- Calculated and not saved: step numbers, which code a test belongs to, the solid arrows, importance, reachable steps, the last tab, counters.

### 4.2 The order of the work

```text
Create ──► job ──► steps (many calls) ─► coverage ─► IDs ─► code analysis ─┬─► flow 1..12 ─► gaps ─► check ─► more flows
              └──► plan (one call) ────────────────────────────────────────┘├─► test links (two answers)
                                                                            └─► texts (many calls)
```

1. **Input.** The final diff comes from local git, at the revision of the review. `diff.ignore` hides files from the agent. `input.ts` makes the batches, and `message.ts` keeps each message under its limit (X5). A file that is too large gets its step from the app.
2. **Steps and plan** run at the same time. The plan needs no steps.
3. **Coverage** gives each changed line to one step, makes the steps without AI, and makes "Other changes". It runs one time.
4. **Code analysis** (section 5). After it, the first part is ready: steps with links.
5. **Flows, test links and texts** run at the same time. The two answers about a test are two
   questions with the same text and different names. Only a step that both name is used. A flow is a part when its gaps
   are closed or marked, and when the flows before it are ready. So the most important flow is
   the first tab, and no tab moves (F1.1 and C4.3).
   After the flows, `check.ts` asks one time which stop shows each behaviour of the plan. The plan
   chose before anyone followed the code, so its own answer is not enough. New flows come last.
6. **Save.** Read the old file, copy the marks, write the new file.

`build.ts` is one function:

```ts
function buildFlows(input: BuildInput, tools: {
  call: Call;                              // one checked call to the agent
  analyse(steps): Promise<Analysis>;
  onChange(content: FlowsContent, progress: Progress): void;
  signal: AbortSignal;
}): Promise<FlowsContent>;
```

A test gives it a false `call` and a false `analyse`. It needs no agent, no folder and no
process.

**The layers call is gone.** Steps are numbered by one reading order. Code
steps come first, then tests with no code. So a test that gets its code later never
changes the number of a code step (C4.2).

### 4.3 One call

`call.ts` keeps the good rules of the draft:

- The input is in the message, because agents cut long tool output.
- The agent names lines. The app finds the step.
- The app checks the answer, and asks one time for a correction in the same session. It uses the better of the two.
- `limits.ts` has each limit one time. The rules for the agent and the checks of the app both read it.
- An answer that cannot be used gives `null`. The caller decides what that means (X2).

It is new that `call.ts` keeps good answers in memory, by a hash of the full message, the
name of the question, the rules, the prompt, the agent and the model. The name is there because
the two questions about a test are equal, and the second must not get the first answer. **Retry is then the same build again**, and good
parts answer at once. No code says "go on from part 7". A build with no failed
part empties this memory. So a new Rebuild asks the AI again.

The agent comes from `agentForSlot("review-flows")`. So presets, model and effort work, and
all three adapters can be used. The port `ReviewAgent` does not change.

### 4.4 The job

```ts
type Build =
  | { status: "running"; buildId: string; revisionKey: string;
      progress: { steps: Count; flows: Count; texts: Count };
      content: FlowsContent | null }
  | { status: "failed"; reason: BuildFailure };
```

`job.ts` holds `Build | null`. That is all state of a build.

- **Start** joins the running build. Two builds at one time are not possible. A start during a sync waits for it, and is then refused, because the revision moved.
- **Stop** aborts one signal. All calls, waiting calls and the analysis listen to it. Then `Build` is `null`.
- **Watch** sends the current state first, and then each change. A closed page only ends its own watch.
- **A mark during the build** changes `content.viewed`. The save keeps it.
- **A sync** stops the build before it removes the worktree, because the agents work in there. The reason is "The PR changed during the build".
- **The end of the CLI** calls `stop()` too. `ReviewServer.stop()` does nothing for running agents today.

**Which content does the screen show?** One rule: the saved file, and else `build.content`. So
the first build shows parts, and a rebuild keeps the old flows until the end (C7.3). There
is no state for it.

### 4.5 Storage

```text
reviews/<host>/<project>/mr-<n>/flows/
  flows.json             FlowsFile
  diff-<buildId>.json    the final diff of this build
  importance.json        the last scores of the old revision, after a sync
  runs/<buildId>/        messages and answers of the build
```

- Writes go through one queue, to a temporary file, and then a rename. The order is: new diff, `flows.json`, delete the old diff.
- A mark reads the newest file, changes it and writes it, in the same queue.
- The diff is saved because git can delete old commits after a force push. It can be 5 MB, so it is not in `flows.json`.
- `runs/` keeps only the last build. The log then helps with a bad flow. It has code of the PR, like the other review files.

**Versions.** `version` is a number. A file with another number, or a file that does not match
the schema, is renamed, as `review.json` is today. The page then shows Create with a notice.
There is no migration, because the user can make flows again. When a later version needs a
migration, that version adds it.

**Marks after a rebuild** (`viewed.ts`). Git gives the diff from the old head to the new head,
and from the old base to the new base. With them, each new changed line finds its old line.
A step keeps its mark when each of its lines was in a viewed step with the same text and side.
A file with no lines, such as an image, must be in neither diff. The marks are read and the new
file is written in one task of the queue, because the user can mark the old flows until then.
`lostMarks` in the file says that git did not have the old commits.

**Scores after a sync** (`keepScores` in `store.ts`). `syncReview` copies the scores of the old
revision, but only when the saved flows are of that revision. The next build deletes them.

### 4.6 Routes

All need the token. All return `404` when the flag is off.

| Route | Contract |
| --- | --- |
| `GET /api/flows` | `{ file, diff, build, size, outOfDate, oldScores, promptChanged, viewedFiles, wasRejected }`. `size` is for the Create page. Starts nothing. |
| `POST /api/flows/build` | `{ revisionKey }`. `204`. Starts or joins. `409` for another revision. |
| `POST /api/flows/observe` | Watches the running build. Never starts one. So the page has one way to watch, also after a start. |
| `POST /api/flows/stop` | `204`, also with no build. |
| `POST /api/flows/viewed` | `{ buildId, stepIds, viewed }` gives `{ viewed, viewedFiles }`. `409` for another build. |

- The stream has the events `build` and `done`, with the SSE helper of the other features. `build` has the full `Build` each time, and not a difference. A full content is 0.2 to 0.5 MB on the same computer, and there are about 20 of them. So the browser has no code to join parts, and no order to get wrong.
- The page loads the diff again only when `buildId` changes.
- **The server decides which files are viewed** (V2). Marks run one after the other, each with its change of the files, so the last one decides. A new mark never takes a file away: only a removed mark does. It changes the step marks, calculates the files, and changes `viewedFiles` in `review.json`. The two files are not one transaction. The rule gives the same result when it runs again, so the next mark repairs a write that failed. The rebuild needs the same rule on the server, so this is one implementation and not two.
- Comments, tags, scores, files and sync use their existing routes.

## 5. Code analysis

The analysis finds links between steps in TypeScript and JavaScript. It also finds the code
behind type members, and says which of two lines in one function runs first.

**In its own process.** The app starts itself again with a hidden command:

- compiled: `mole-tools __flows-code`
- from source: `bun src/index.tsx __flows-code`

I tried this with a small compiled app with TypeScript inside, and it works. `index.tsx`
handles the command before it reads the config or starts Ink. It loads the compiler only
then, so other commands do not pay for it.

**In:** one JSON object on stdin with the worktree, the head commit and the lines of each
step. **Out:** one JSON object on stdout with `links`, `outsideUses`, `implementations` and
`blocks`. `blocks` has the start, the end and the kind of each function and loop in the
changed files. So the server answers "which line runs first" without a compiler.

**Limits** (`process.ts`): 30 seconds and 4 GB. macOS has no simple memory limit for one
process, so the parent reads its memory each second and stops it above the limit. The result
is a value, and never an exception:

```ts
type Analysis =
  | { status: "ready"; facts: { links; outsideUses; implementations; blocks } }
  | { status: "none"; reason: "no-typescript" | "time" | "memory" | "failed" };
```

With `none`, the build goes on. The arrows then come from the AI only, the order is not
checked, and the page says so (X3.4).

**Risk:** one large change in a repo with 18,000 files needed 4.1 GB. It would stop at the
limit. The user then has flows without cards.

## 6. The shared diff

`DiffView.tsx` becomes parts with one job each, in `ui/diff/`:

| Part | Its job |
| --- | --- |
| `code-highlight.tsx` | The colours of one line, its changed words, and marked names |
| `diff-rows.ts` | Pure. From a file, its parts, the source and the opened gaps to a list of rows |
| `DiffTable.tsx`, `DiffLineRow.tsx` | Draw the rows, with comments, tags, selection, drag and importance |
| `DiffHeader.tsx` | The path, the counts, Find, the layout, whole file, tag and Viewed, with a place for more controls |
| `use-find.ts`, `use-opened-gaps.ts`, `use-collapsed-diff.ts`, `use-collapsed-discussions.ts` | One piece of state each |
| `DiscussionCard.tsx`, `ImportanceStrip.tsx`, `Draft.tsx`, `RenderedMarkdown.tsx` | Moved out as they are |
| `DiffView.tsx` | The Code tab: its own scroll area, header, file title, Markdown and table |

**A row knows its place.** `diff-rows.ts` gives for each row the line, and its place in the
*full* diff of the file, or `null` for a line that is not in the diff:

```ts
interface LineRow { line: DiffLine; place: { hunk: DiffHunk; hunkIndex: number; … } | null; … }
```

A comment, a score and a drag need a place. A tag does not. So D4.4 has one implementation,
and Flows cannot have other rules than Code.

**Code** gives the table one part: the full file. **Flows** gives it the parts of the step.
`diffContextGaps` takes the parts too, because a full diff is only the case with all parts.
So a line has one place, one name for Find and one header for a tag, in each part of the diff.
It also repairs a small fault in Code: a deleted file offered its lines a second time.

**What Flows adds comes as one prop**, `decorate(row)`. It starts with the sign for "this
step". Slice 6 adds a name to mark and a label at the end of the line, and slice 8 adds titles
between parts. The table knows nothing about links.

**The comments come as one object.** Code and Flows both need the same 12 props for drafts,
discussions and tags. They become one `DiffComments` object, made one time in `main.tsx`.

**Proof that Code does not change:**

1. The existing `DiffView.test.tsx` (3,519 lines) passes. Only its import paths can change.
2. A script draws a set of invented diffs with the old and the new version, and compares the HTML. The set has: inline and side by side, a new, deleted, renamed and binary file, expanded lines, whole file, Find, comments, drafts and scores. The HTML must be equal.
3. Screenshots of the Code tab before and after, at 1280 and 1728 pixels, in both themes.

## 7. Which step is open

`place.ts` is a pure reducer with one state:

```ts
type TabPlace =
  | { tab: "flow"; flowId: string; stop: number }
  | { tab: "important"; stepId: string };   // its place in the list

interface Place {
  at: TabPlace;       // where the tab stands, or waits
  stepId: string;     // the step on the screen
  scroll: number;
}

interface PlaceState {
  now: Place;
  trail: Place[];                    // for Back
  tabs: Record<string, TabPlace>;    // where each other tab was
  openTests: string[];
  visit: number;                     // one more with each move
  arrival: { line: CodePlace | null; test: string | null };
}
```

- **A side trip is not a state.** It is true when `stepId` is not the step of `at`.
- Next, Previous, the words on the buttons and the current stop are calculated from `now` and the flows.
- The list tab stands on a *step*, and not on a number. The list can change with a score, and then a number would point to another step.
- `visit` changes with each move. The scroll position is set one time for each visit.
- The state is saved with the `buildId` in the browser session, for Code, Overview and a reload.
- Moves are `open`, `next`, `previous`, `back`, `tab`, `stop`. Cards, names, options and nodes all use `open`. So Back is the same for all.

**The graph** is one saved choice, `wantsGraph`. The graph shows when
`wantsGraph && at.tab === "flow"`. So the last tab can never show it, and the choice is
still there in the next flow (G6). A press on a node opens the step and sets it to false.

**The last tab** (`important-list.ts`) is a pure function:

```ts
function importantList(model, status, keptId): {
  first: string[];       // nothing in a flow leads to them
  reachable: string[];   // a card or a test leads to them
  others: number;        // code steps that are only in Code
}
```

It walks from all stops over the cards, the linked lines and the tests to find what is
reachable. `keptId` is the step where the last tab stands: it stays in the result. The result
says nothing about scores that wait or failed. With no scores it is only empty, and the row of
tabs says the state of the scores beside it. So the user cannot open an empty list, and
`place.ts` needs no place without a step. While flows are still being made, the list is not
calculated.

`use-place.ts` joins the place and the list, because each one needs the other. A page with no
flow has no place until the scores give a step.

**Tabs that do not fit.** Only the flow tabs scroll. The last tab is outside of their box, so
it is always in sight. The box has a faded edge, and a button says how many flows are hidden
and lists them. `use-hidden-tabs.ts` measures this, and keeps the open tab in sight.

**Grouped flows** ([features.md, section 19](features.md#19-grouped-flows)) changes only what
the screen shows. `groupFlows` takes the flows of the model and gives tabs. A group is a
`FlowView` like each flow, with its flows in `members`, and its stops are its steps, each one
time. So `place.ts`, the counters and the marks need no second way to work.

- `flowId` in a place is the ID of a group or of a flow. `findFlow` gives the flow and the tab
  that has it. A flow inside a group is the flow that the user follows.
- **The flag can change while a step is open.** Without groups, each flow is still there, but a
  group is not. `leaveGroups` then moves a place in a group to the first flow of the group that
  has the step. The other way needs nothing: the flow is then followed in its group.
- **During a build there are no groups**, because a new flow can change them. At the end, the
  path takes the place of the row of stops. It is higher, so `FlowsPage.tsx` keeps the first
  line of code in its place. It does the same when the flag changes.
- The small path and the large one are one layout with two sizes. Both use `graph-layout.ts`.

## 8. What the pointer is on

`pointing.ts` replaces six pieces of the draft. It is a pure function from a state and an
event to a new state, and a small store that runs the timers in that state.

```ts
type Source =
  | { kind: "card"; stepId: string }          // also the row of a test
  | { kind: "line" | "name" | "label"; line: string; targets: Target[] }
  | { kind: "option"; line: string; target: Target };

interface Pointing {
  over: Source | null;                       // the pointer or the keyboard
  list: { line: string; targets: Target[]; anchor: Element } | null;
  preview: { source: Source; stepId: string; anchor: Element } | null;
  opens: { preview; ms: number } | null;     // the store runs one timer for each
  closes: { ms: number } | null;
}
```

**One object for each visit.** The page makes a new store when `visit` changes, and when the
code and the graph change places:

```ts
const pointing = useMemo(() => createPointing(arrival), [visit, showsGraph]);
```

The old store ends its timer and is gone. The new one has no preview, no list and no timer.
**No code closes anything after a move.** A new way to move cannot forget it, because all
moves go through `place.ts`. Leaving the Flows view removes the store too.

All that the user sees is calculated from this object:

| On the screen | Rule |
| --- | --- |
| Dark layer | `preview !== null` |
| Strong lines | The lines that link the open step with the step of `over`, else of `preview`, else of `list` |
| Cards that glow | The targets of `over`, else of `list` |
| The column scrolls | To the first card that glows, after 200 ms |
| The list | `list !== null` |

There is no way to set the dark layer. `Preview.tsx` draws it in the pane of the code, together
with the preview. So the layer cannot be there without a preview.

**One preview.** `Preview.tsx` is there one time in the page, not in each card and each file.
Cards, names, labels and options only send `enter`, `leave` and `press`. One table has the
times: 400 ms for a card, 300 ms for a name, a label and an option, 150 ms for the next
option, and 250 ms to close. With an open list it is 500 ms to close, because the way from an
option into the preview is longer.

**Special cases, as rules of the reducer:**

- *A card that appears under a still pointer* (P1.3). A card that is under the pointer when it is drawn says so in its `enter`, until a `leave`. Then `enter` starts no timer. The same is true for an `enter` at the place of the last move, because the page moved and not the pointer. The page keeps this place with a listener on the window: an open menu does not give its events to the page.
- *After a press on a link* (L2.2). A new store starts with `over` set to the link that the user came through.
- *A name or a label.* Only a move of the pointer on it starts the timer, because a line can come under a still pointer.
- *A drag.* A move with a pressed button, or with selected text, starts no timer.
- *Into the preview.* `enter` on the preview stops the close timer. While the pointer is between an option and the preview, another option needs 150 ms, so passing over it changes nothing.

**Where the preview goes** (`preview-spot.ts`) is a pure function from four rectangles: the
pane, the line, the source and the list. Its order for a list is: under the list, then above
the line, then beside the list. Each place needs a height of at least 200 pixels, and each
place keeps the line and the list free.

**The strong line in the dark layer.** The draft cut holes in the layer, with rectangles that
it found in the page. The new version uses the CSS of the rows: when a preview is open, the
layer is one element over the code, and the strong rows are above it. It needs no
rectangles, no scroll listener and no search in the page. A strong row that scrolls below
the header of the file must stay below it, so the header is above both and has its own dark
cover.

**Performance.** The store is outside of the React state. A row or a card listens only to its
own answer, as in the draft. So a move of the pointer does not draw the diff again.

## 9. The model of the screen

`model.ts` stays, in two parts, so that a mark does not calculate all again:

- **Structure**, from the content: numbers, sides, tests, linked lines, arrows. It changes only with the content.
- **Status**, from marks, scores, drafts and discussions: viewed, importance and counts.

The view has two contexts: `FlowsContext` for the model, the place and the actions, and
`PointingContext` for the store of this visit. The host gives the comments object of
section 6, and a few actions: open in Code, change a score, use scores again.

`use-flows.ts` loads and watches. A mark shows at once. When the server refuses it, the mark
goes back and the page says why (V1.2).

## 10. From the button to the screen

1. The user presses **Create flows**. `use-flows.ts` sends `POST /api/flows/build` with the revision.
2. `route.ts` checks the flag and the revision, and asks `job.ts` to start or to join.
3. `job.ts` takes the final diff, the active prompt and the agent, and calls `buildFlows`.
4. The step calls run. Each result changes `progress`, and the stream sends `Build`.
5. Coverage gives IDs. The second process gives the links. `content` is no longer `null`.
6. Each flow that is complete changes `content`. The model makes one more tab. `place.ts` starts at the first stop of the first flow.
7. The user marks a step. The mark goes to the job, because the build ID is that of the job.
8. The last call ends. `job.ts` saves the file, and `Build` is `null`. The page reads the file. Its IDs are the same, so the place stays.
9. The scores are ready, or were ready before. `important-list.ts` gives the last tab.

## 11. Large decisions

| Decision | Alternative | Why not |
| --- | --- | --- |
| The build is a job in the review server, in memory | A second background program that goes on after the CLI ends | The server is already the owner of all runs. A build takes about 5 minutes. A second program needs its own locks and updates. |
| Many small calls, checked by the app | One long session that makes all | Measured: 14.5 minutes against 4.5, and it missed code. |
| Retry by remembering good answers | Save the state of each part and go on from there | It needs a second form of a half-made result. The memory needs only a hash. |
| The stream sends the full state | Send each part, and join them in the browser | Two places would join parts. The full state is small on one computer. |
| TypeScript in a second process of the same app | A Bun worker in the server | A worker shares the memory of the server. It cannot have its own limit, and the server stops with it. |
| The TypeScript compiler | CodeGraph | On the test PR, TypeScript found 16 of 16 calls and CodeGraph 13. Only TypeScript found the full path. |
| Split the diff in parts | Keep `DiffView`, with a mode for Flows | The draft did this. Each new wish of Flows is then a risk for Code. |
| A new pointer model for each visit | One model with a reset in each move | A new way to move can forget the reset. This was the fault of the draft. |
| The server decides which files are viewed | The browser decides, as in the draft | The rebuild needs the rule on the server too. |
| Flows in their own folder | A field in `review.json` | The result is large, and each chat message would write it again. |
| `dagre-d3-es` for the graph | Our own layout | It is already in the app through Mermaid, in the same version. It added 33 KB with the graph. |
| No layers | Keep the AI call for the numbers | It costs 1 to 2 minutes of agent time for each build, for one digit. |

Two of these change how the app is built and need an ADR. Both are drafts:

- [ADR 0009](../../docs/adr/0009-flows-code-analysis-process.md): the TypeScript compiler in a second process.
- [ADR 0010](../../docs/adr/0010-flows-build-with-small-checked-calls.md): small calls that the app checks.

ADR 0005 (`ReviewAgent`) and ADR 0006 (prompts) stay as they are. ADR 0006 gets one note: an
unknown slot in the config is kept and ignored.

## 12. Risks

1. **Claude and OMP are not tested with the build.** The default agent is Claude. 16 processes at one time can reach a limit of an account.
2. **Memory of the analysis.** See section 5.
3. **Cost.** The largest test used 11.5 million input tokens, of which 9.9 million came from the cache. The test links use the most, because each batch has all product code, two times.
4. **The flows miss server behaviour.** Five important ones had no flow in two of three PRs. The last tab helps only when their score is High or Critical.
5. **The split of `DiffView`** touches the most used part of the app.

## 13. Tests

| Level | What | How |
| --- | --- | --- |
| Pure code | Coverage, links, arrows, marks after a rebuild, numbers, place, pointing, the last tab, the place of a preview, rows of the diff, graph | `bun test`, with small invented data and no DOM |
| Build | The order of parts, a correction, a failed part, stop, retry, limits | A false `call`, and `FakeReviewAgent` for `call.ts` |
| Analysis | Links and members | A small repo in a temporary folder. One test starts the real second process, and one stops it at each limit. |
| Store and routes | Each route, the flag, `409`, two marks at one time, a broken file | `createReviewRoutes` with a temporary folder, like the one pager |
| View | Each feature of cards, lines, preview, graph and keys | `happy-dom`, with one invented result with 12 steps |
| Compiled app | Each file of the page, and `__flows-code` in the real binary | `scripts/check-build.ts`, in each build and so in each release |
| Browser | 1280 and 1728 pixels, both themes, panel docked, floating and hidden, inline and side by side | By hand and with a script, on an invented PR and on a private saved result |

**The test for the dark layer** (P5.2) is a table: each source of a preview, times each way to
move. For each pair, open the preview, move, and check that there is no preview, no list, no
dark layer and no timer. `pointing.ts` and `place.ts` make it possible without a browser. Four
of the pairs also run in the page.

**Draft tests that move:**

| Tests of the draft | Where |
| --- | --- |
| `navigation.test.ts` (10), `flow-graph.test.ts` (9), `reading-order.test.ts` (3), `member-code.test.ts` (3), `step-lines.test.ts` (6) | Move with small changes. |
| `model.test.ts` (15) | Move. The tests about layers change. The two tests of the file rule go to `viewed.ts`. |
| `flows.test.ts` (4) | Move to `links.ts`, without call links of the AI. |
| `generate.test.ts` (14), `order.test.ts` (1), `sample.test.ts` (6), `links.test.ts` (5) | Move. The names of the calls and the IDs change. |
| `LinkedLine.test.tsx` (12), `LinkedSteps.test.tsx` (2), `FlowsPage.test.tsx` (4), `FlowGraph.test.tsx` (7) | Keep what they check. Write the setup again, because it uses the old context. |
| `link-preview.test.ts` (4) | Keep the case with a proved line. Remove those that guess. |
| The new cases in `DiffView.test.tsx` and `diff-context.test.ts` | Move with slice 3. |

Do not move the tests that use the false states of the prototype.
