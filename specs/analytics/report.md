# Review analytics: report

**Status:** Approved by Daniel on 2027-01-01. His answers are in [What you decided](#what-you-decided).
All slices are built. What the code proved wrong is corrected here, and listed in [What the build changed](#11-what-the-build-changed).
**Date:** 2027-01-01. **Based on:** commit `3b6faf2` of `danieloxer14/flows` (PR #210, not merged).
**Question:** Is **Flows** a more effective way to review a PR than **Layers / Files**?

Paths without a start are in `src/features/review/`. All examples are invented.

## Short answer

1. **We can measure it.** Almost all that you asked for is possible. mole-tools already knows each action, and SQLite is already in Bun and in the compiled app. No new dependency is needed.
2. **The list has 28 events.** 23 are in your list. One comes from your decision about "viewed" and "done". I propose 4 more.
3. **The most important missing event is time.** Your list has actions, but 6 of your charts need active time. I propose one event for it, `time_spent`.
4. **"Viewed" and "done" are two events** (decided). `..._viewed` means that the code was shown. `..._marked_done` means that you finished it. A hover is a view, and never done.
5. **Speed alone will favour Flows.** A section is small, so it is fast by definition. So the dashboard also shows time per changed line, and how much important code you opened before you approved.
6. **You always choose the mode yourself, and that has a cost.** If you use Flows for the hard PRs, the charts compare PRs and not modes. So the dashboard always shows how the PRs of each group differ. It never says that a mode is better.
7. **It needs patience.** About 20 PRs in each mode can show a time that is half as long. About 80 in each mode are needed to show 30% less time.
8. **Start with the events.** The first four slices collect data. The dashboard comes after them.

### What you decided

| Decision of 2027-01-01 | Where |
| --- | --- |
| "Viewed" is that the code was shown. "Marked done" is another event. | [3.1](#31-viewed-and-done) |
| Time per changed line is part of the comparison. | [C7](#73-layers-beside-flows) |
| A PR that you reviewed in both modes is in a "mixed" group. | [5.1](#51-layers-flows-or-mixed) |
| The dashboard has filters for time and PR. | [7.1](#71-filters) |
| You always choose the mode freely. The app suggests nothing. | [5.2](#52-what-can-make-the-comparison-wrong) |
| The chat name and the text of an agent comment are not stored. Only the chat ID, and the length and result of the comment. | [6.6](#66-private-text) |
| After an approval, the app asks one question: "How well did you understand this PR?", from 1 to 5. You can close it. | C10 |
| Time to approval is active time. The clock time is in the tooltip. | [4](#4-time) |

## 1. Event list

"Asked" is in your list. "Decided" comes from your decision. "Proposed" is from me.
The codes at **Needed by**, such as G2 and C4, are the numbers in [section 7](#7-dashboard).
Each event also has the common fields of [section 2](#2-common-fields).

Three rules are true for all events:

- **The server writes the events about results.** Examples are generated, approved, sent and marked done. So a reload, a second tab or a new render can never write them again.
- **The browser writes the events about the screen.** Examples are viewed, time, and the agent panel. It looks at what is on the screen, and not at each click. So a new way to open a file cannot be forgotten.
- **The browser sends only what you did**, such as "file X is open". The server adds the size and the importance. So both modes use one definition of size.

### 1.1 Table `pr_events`

**`pr_opened`** (asked: PR opened)
- Fields: `pr_name` text, `changed_lines` int, `changed_files` int, `test_lines` int, `ignored_files` int, `ignored_lines` int, `is_own` bool, `is_approved` bool or empty.
- Fires: at the first `GET /api/state` of a run of `mole-tools review` (`routes.ts`, `reviewRoutes`).
- Fires also: when you turn the flag on during a review.
- Not: on a reload, on a second tab, or for a start with `--no-open` where nobody opens the page.
- `is_approved` is what the host said at that moment. Without it, an approval from before the first event looks like a new one.
- Needed by: the PR filter, G1, and all size buckets.

**`pr_synced`** (asked)
- Fields: `old_head_sha` text, `changed_lines` int, `changed_files` int, `files_lost_done` int.
- Fires: when the review moved to another revision (`routes.ts`, `syncInternal`, after `syncReview`). Also for a start with `--refresh` (`setup.ts`, `setupReview`).
- Not: when Refresh finds no new revision. That path only updates the title and the description (`syncReviewMetadata`).
- Needed by: G2 and C1, to know the size after new commits.

**`pr_approved`** (asked)
- Fields, what you asked:
  - Layers: `layers_total` int, `layers_done` int.
  - Flows: `flows_total` int, `flows_done` int. A flow is done when all its steps are done, as its tab shows today.
  - Importance: `importance_progress` real. This is the bar of the app, from 0 to 19, with its target at 13.
  - Chats: `chats_used` int. This is the number of chats with at least one message.
- Fields, proposed:
  - `source` text: `app` or `remote`.
  - Size and progress: `changed_lines`, `changed_files`, `files_done` int.
  - Coverage: `important_lines`, `important_lines_opened`, `important_lines_done` int. See [3.6](#36-importance).
  - Comments: `comments_sent`, `comments_in_remote` int.
  - `was_out_of_date` bool, `is_own` bool.
- Fires: when the host accepted the approval (`routes.ts`, `approval`, action `approve`). With `source = remote`, it fires when a later read of the approval finds it (`refreshApproval`), and the last state that the database knows is "not approved".
- Not: for a failed approval, or when the read finds an approval that is already stored.
- Needed by: G1, C1, C9.

**`pr_unapproved`** (proposed)
- Fields: none.
- Fires: when the host accepted it (`approval`, action `unapprove`).
- Why: without it, an approval by mistake stays in the count.
- Needed by: G1, C9.

**`pr_opened_in_remote`** (asked)
- Fields: none.
- Fires: on a press on **Open in GitHub** or **Open in GitLab** (`ui/components/MrHeader.tsx`).
- Not: for links inside the description or a comment.
- Note: `IconButton` ignores `onClick` when it has an `href`. The build must change that.
- Needed by: G12.

**`review_rated`** (proposed, and decided)
- Fields: `understanding` int from 1 to 5.
- Fires: when you answer the question after an approval.
- Not: when you close the question.
- Needed by: C10.

### 1.2 Table `generation_events`

All four have `status` text (`ready`, `failed`, `stopped`), `duration_ms` int, `agent` text, `model` text and `is_first` bool.
They fire one time for each run of the agent. They do not fire for a saved result, or for a second tab that joins the run.

**`layers_generated`** (asked)
- Fields: `layer_count` int, `files_in_no_layer` int.
- Fires: when the run ends (`routes.ts`, `startLayerGeneration`).
- Not: when `runId` is `cached`, or when a sync made the result useless.
- Needed by: G11. `files_in_no_layer` is for C9: nothing checks today that the layers have every file.

**`importance_generated`** (asked)
- Fields: the importance distribution as changed lines for each score: `lines_skip`, `lines_low`, `lines_moderate`, `lines_high`, `lines_critical`, `lines_unscored` int.
- Fires: after the result is saved (`routes.ts`, `runImportance`).
- Not: when you change a score. See [3.6](#36-importance).
- Needed by: G4, G11.

**`flows_generated`** (asked)
- Fields: `flow_count` int, `stop_count` int, `step_count` int, `steps_in_no_flow` int, `left_out_flows` int.
- Fires: when the build is saved (`flows/route.ts`, `saver`), or when it failed or you stopped it (`flows/job.ts`, `FlowsJob.end`).
- `steps_in_no_flow` counts all steps that no flow has. Tests are in it, because a flow never has a test as a stop. So is the step that the app makes for files that `diff.ignore` hides.
- Needed by: G11, C9.

**`one_pager_generated`** (asked)
- Fields: `is_edit` bool. True means that a chat changed the document. `is_regenerated` bool.
- Fires: when the run ends (`routes.ts`, `startOnePager`). For an edit: after a one pager chat turn, when the document is different (`routes.ts`, `chat`).
- Not: for a chat turn that left the document the same.
- Needed by: G11, G13.

### 1.3 Table `view_events`

**`mode_changed`** (asked)
- Fields: none. The common field `mode` is the new mode.
- Fires: when the mode on the screen becomes another one. The causes are the header (`onViewChange`), a file link in a chat (`openFileRef`), **Open in Code** in Flows (`host.onOpenCode`), and the tabs Layers and Files.
- Not: at the start, on a reload, or for a press on the open mode.
- Note: the tabs Layers and Files keep their state inside `LayerPane` today. The build must move it to `main.tsx`.
- Needed by: C8.

**`diff_viewed`** (asked: Diff viewed)
- Fields: `file` text, `changed_lines` int, `importance` int or empty, `ranges` JSON (see [3.5](#35-unique-lines)).
- Fires: when the diff of a file is on the screen in Layers or Files for 1 second of active time.
- Not in these cases:
  - Code is hidden. `DiffView` is always there, also behind Overview, and it opens the first file by itself.
  - The diff is closed: it has more than 800 lines, or `diff.ignore` hides it (`useCollapsedDiff`). It fires after **Expand diff**.
  - The file and its revision are the same as the last ones of this tab. This covers a reload, a new `/api/state`, and a return from Overview. After a sync it is new code, so it is a new view.
- Needed by: C1, C9, and "opened" beside G2 and G3.

**`section_viewed`** (asked: Section viewed)
- Fields: `view_action` text (`full`, `inlineHover`, `cardHover`), `file` text, `files` JSON, `build_id` text, `step_id` text, `group_id` and `flow_id` text or empty (see [3.7](#37-flows-and-grouped-flows)), `opened_by` text, `is_test` bool, `changed_lines` int, `importance` int or empty, `ranges` JSON, `hover_count` int, `hover_ms` int.
- `opened_by` says what you did: `start` (the app opened it), `next`, `previous`, `stop` (the row of steps or the graph), `tab` (another flow), `link` (a look from a card, a name or a link, while the flow waits), `back` (Back, and each other way to end such a look), or `test` (a test below its step). It is empty for a hover.
- Fires with `full`: when a step is open and its code is on the screen for 1 second of active time (`ui/flows/FlowsPage.tsx`, `place.now.stepId`). Also when you open a test below a step (`StepTests.tsx`).
- Fires with `cardHover` or `inlineHover`: when a preview closes (`ui/flows/Preview.tsx`, `PreviewOf`). The source `card` is a `cardHover`. The sources `name`, `label` and `option` are an `inlineHover`. The keyboard focus opens the same preview, so it counts in the same way.
- Not in these cases:
  - The graph is open. The step is still there, but it is invisible (`showsGraph`).
  - The saved place comes back after a reload or after a look at Code (`readPlace`).
  - You hover again on the same step while the same step is open. This adds to `hover_count` and `hover_ms` of the first row.
  - The pointer only passes. A preview opens after 300 ms on a name, and after 400 ms on a card.
  - A card only shows its four lines of code.
- Needed by: C1, C9, C11, and "opened" beside G2 and G3.

One action never fires both `diff_viewed` and `section_viewed`. `diff_viewed` is for Layers and Files. `section_viewed` is for Flows.

### 1.4 Table `done_events`

All three have `is_done` bool. It is false when you take a mark away. The last row decides.

**`file_marked_done`** (asked: File viewed)
- Fields: `file` text, `changed_lines` int, `importance` int or empty, `ranges` JSON, `was_opened` bool. It is true only when all changed lines of the file were shown before.
- Fires in Layers and Files: when the checkbox changed the saved mark (`routes.ts`, `progress`).
- Fires in Flows: when the last step of a file is done (`flows/route.ts`, `changeViewed`).
- Not in these cases:
  - The file has the mark already, for example from a second tab.
  - A rebuild of the flows keeps old marks (`saver`), or a sync removes marks (`syncedState`).
  - You mark a layer. This does not mark its files.
- Needed by: G1 to G4, C2 to C4, C7, C9.

**`section_marked_done`** (decided)
- Fields: `build_id`, `step_id`, `file` text, `files` JSON, `is_test` bool, `changed_lines` int, `importance` int or empty, `ranges` JSON, `was_opened` bool, with the same rule as for a file.
- Fires: when the server saved the mark (`flows/route.ts`, `changeViewed`). One row for each step, also for **Mark all as viewed**.
- Not: when the step has the mark already, or when a rebuild keeps it (`keptMarks`).
- Needed by: G2, G4, C2 to C4, C9.

**`layer_marked_done`** (asked: Layer viewed)
- Fields: see [3.3](#33-layer-marked-done).
- Fires: when the button of the layer changed the saved mark (`routes.ts`, `progress`, `layerId`).
- Not: when the layers are made again. This removes every layer mark.
- Needed by: C9.

### 1.5 Table `time_events`

**`time_spent`** (proposed)
- Fields: `place` text (`diff`, `overview`, `one-pager`, `graph`, `chat`, `waiting`), `active_ms` int, `file` text, `build_id` text, `step_id` text, `group_id` and `flow_id` text or empty, `shown_lines` int, `scroll_share` real from 0 to 1.
- One row is one visit to one place. It starts when the place comes on the screen. Every 15 seconds the browser sends the new total, and the server updates the same row. It ends when you go to another place.
- Not: for a hidden or idle page, or while the dashboard or Settings is open. See [section 4](#4-time).
- `shown_lines` is the size of the open step, with its open tests. All of them are on the screen at the same time.
- `scroll_share` is how far down you got. Without it, a file of 600 lines counts as fully seen when you only saw its top.
- Needed by: G5, G6, G9, G10, C1, C4, C7, C8, C9.

### 1.6 Table `chat_events`

All have `chat_id` text and `chat_kind` text (`review`, `one-pager`).

**`chat_created`** (asked: New agent chat)
- Fields: `origin` text (`button`, `explain`, `auto`).
- Fires: after `createChat` or `explainComment` saved the chat (`routes.ts`).
- Not: for the first empty chat of each review, which `setupReview` makes. `auto` is the chat that the one pager tab makes by itself. It does not count as a chat of yours.
- Needed by: G8.

**`chat_message_sent`** (asked)
- Fields: `user_messages` int, `agent_messages` int, `tagged_files` JSON, `tagged_ranges` int.
- Fires: when the server accepted the message, directly before `runChatTurn` (`routes.ts`, `chat`).
- Not: for a message that it refused, such as one in a busy chat.
- Needed by: G8, C5.

**`chat_message_received`** (asked)
- Fields: `user_messages` int, `agent_messages` int, `status` text (`complete`, `stopped`, `failed`), `duration_ms` int.
- Fires: one time when the turn ends (`routes.ts`, `chat`, the result of `runChatTurn`).
- Not: for each part of an answer. One answer can be several entries in the saved chat, because each tool call splits it. So `agent_messages` counts turns, and not entries.
- Needed by: G8.

**`line_tagged`** (asked)
- Fields: `file` text, `side` text, `start_line` int, `end_line` int.
- Fires: when a new tag is added (`ui/main.tsx`, `handleLineSelection` and `handleMarkdownTag`).
- Not: for the same tag again, or for a tag on the description or the one pager.
- Needed by: G13.

**`file_tagged`** (asked)
- Fields: `file` text.
- Fires: when a new tag is added (`ui/main.tsx`, `handleFileTag`).
- Not: for the same tag again.
- Needed by: G13.

**`chat_toggled`** (asked)
- Fields: `is_open` bool, `cause` text (`button`, `tag`, `explain`).
- Fires: when the panel opens or closes (`ui/use-agent-panel.ts`, `show`, `collapse`, `reveal`).
- Not: for the saved layout at the start. A tag on a closed panel opens it, so `cause` keeps this apart from a press.
- Needed by: G13.

**`chat_mode_changed`** (asked)
- Fields: `is_docked` bool.
- Fires: on a press on Dock or Float (`ui/use-agent-panel.ts`, `toggleFloating`).
- Needed by: G13.

### 1.7 Table `comment_events`

All have `draft_id` text, `file` text, `side` text, `start_line` int and `end_line` int.

**`comment_opened`** (asked)
- Fires: when the server made the draft (`routes.ts`, `commentDraft`).
- Not: for a saved draft that shows again.
- Needed by: G7.

**`comment_from_chat_started`** (asked)
- Fields: `chat_id` text.
- Fires: when the run starts, after all checks (`routes.ts`, `commentFromChat`). A retry is a new start.
- Needed by: G7.

**`comment_from_chat_ended`** (asked)
- Fields: `chat_id` text, `status` text (`ok`, `failed`, `stopped`), `duration_ms` int, `comment_length` int.
- Fires: one time for each start, also when you stop it or close the page.
- Needed by: G7.

**`comment_sent`** (proposed)
- Fields: `comment_length` int, `importance` int or empty.
- Fires: when the host accepted the comment (`routes.ts`, `sendComment`).
- Why: your dashboard has "Comments added". An opened draft is not an added comment, because you can cancel it.
- Needed by: G7, C6, C9.

### 1.8 Events that I left out

| Event | Why not |
| --- | --- |
| Importance changed | The app already keeps each change, with your reason (`importance-ledger.ts`). |
| Draft cancelled | It is opened and not sent. No number needs more. |
| Flow done, flow opened | `section_viewed` and `section_marked_done` have all that is needed. |
| Review closed | Time comes from `time_spent`, which also works after a crash. |
| Find, expand, inline or side by side | No question needs them. |

## 2. Common fields

| Field | Type | Reason |
| --- | --- | --- |
| `event_id` | text | The browser can send an event again after an error. The same ID is stored one time. |
| `event` | text | The name. Several events are in one table. |
| `at` | text | UTC, with milliseconds. The dashboard shows your local time. |
| `pr_id` | text | See below. |
| `mode` | text | `overview`, `layers`, `files` or `flows`. Empty for a result that comes in the background, such as `layers_generated`. |
| `flows_view` | text | `single` or `grouped`: the view that Flows has. Empty when `mode` is not `flows`. |
| `visit_id` | text | One run of `mole-tools review`. It stops a second `pr_opened`, and says how often you came back to a PR. |
| `head_sha` | text | The first 12 characters. Line 40 is other code after new commits. |
| `app_version` | text | A new version can change Flows. Then old and new data must be kept apart. |

**PR id** is the host, the project and the number, in lower case:
`gitlab.example.com/acme/shop!42` or `github.com/acme/shop#42`.
The number alone is not enough, because each repository has a number 42.
The review folder uses the same three parts (`paths.ts`, `getReviewPaths`).
A project that moves gets a new PR id. That is rare, so I accept it.

**Visit** is a new word. `CONTEXT.md` already uses "review session" for the conversation with an agent.

**How the server knows the mode.** The browser tells the server each change of mode at once. It tells the view of Flows in the same way. The tab with the focus decides. An answer of an agent gets the mode of its question.

**The filters have all that they need.** Each event has `at` and `pr_id`. The name of a PR comes from its newest `pr_opened`. Without one, the filter shows the PR id.

## 3. Definitions

### 3.1 Viewed and done

This is decided. The app uses the word "Viewed" for the checkbox, and this label does not change. So the word has two meanings, and this table is the only place where they meet:

| Your list | Event | Meaning | Label in the app |
| --- | --- | --- | --- |
| Diff viewed | `diff_viewed` | The diff of a file was shown | None |
| Section viewed | `section_viewed` | The code of a step was shown | None |
| File viewed | `file_marked_done` | You finished the file | Checkbox **Viewed** |
| (your decision) | `section_marked_done` | You finished the step | Checkbox **Viewed**, or **Viewed, next** |
| Layer viewed | `layer_marked_done` | You finished the layer | The check button |

"Section" in an event name is a **step** of Flows in the code.

**A hover** is a view with its own `view_action`. It never marks anything as done. It also never starts the time to approval. Each number that uses views counts only `full`, and can show hovers in a separate part. There is one useful group: important code that you only saw in a preview.

**Which one does each number use?**

| Words in your request | I recommend | Reason |
| --- | --- | --- |
| "lines reviewed", "files reviewed" | done | A view can be one second. Done is your own statement. |
| "importance viewed" | done | You put "viewed" in quotes, which is the checkbox. |
| "Lines reviewed (viewed sections)" | done | The same number must mean the same in both modes. |
| "Time to viewed" | done | Code is shown at once, so the time to shown is always zero. |
| "first file view" | viewed, `full` only | The work starts when you see code. |
| "View time per file" | time | It is how long the diff was on the screen. |

Where a number uses done, the dashboard shows "opened" in a lighter colour beside it. This helps when you forget to mark.

### 3.2 Mode

I recommend four modes: `overview`, `layers`, `files` and `flows`.

- **Files is its own mode in the data.** It shows the same diff as Layers, but without the guide of the agent. If we store both as `layers`, we can never separate them again.
- **The comparison puts Layers and Files together**, because your question is "Layers / Files against Flows". A switch in the dashboard can show them apart.
- One column `mode` is better than two sets of events. A query then works for both modes.
- The one pager is a tab of Overview. `time_spent.place` keeps it apart.

### 3.3 Layer marked done

You were not sure about the importance fields. The code has one important fact: **marking a layer does not mark its files.** The layer becomes green, and its files stay open.

So each important line of the layer is in exactly one of three groups when you mark it:

| Field | Meaning |
| --- | --- |
| `layer_id`, `layer_name` text | The layer |
| `files_total`, `files_done` int | What you asked for |
| `important_lines` int | Changed lines with the score High or Critical |
| `important_lines_done` int | In files that you marked yourself |
| `important_lines_opened` int | In files that you opened but did not mark |
| `important_lines_swept` int | In files that you never opened. The layer mark swept them in. |
| `layer_files` JSON | Each file of the layer: its name, `done`, `opened` or `swept`, its lines and its importance |
| `changed_lines` int | The size of the layer |

The last three numbers together are `important_lines`. An example: a layer has 120 important lines. You marked files with 80 of them. You only opened files with 30. So 10 were swept in, and the dashboard can name the file.

`layer_files` has all files, and not only the swept ones. So the app can fill the important lines when the scores come later.

### 3.4 Diff size and PR size

**Diff size is changed lines**: added and deleted lines, without the unchanged lines around them.

- **One basis for both modes.** The size comes from the final diff, which Flows uses too (`finalDiff`). When you hide whitespace changes, Code shows fewer lines than Flows. The stored size does not follow that setting.
- **Files that `diff.ignore` hides do not count.** These are lock files and snapshots. `pr_opened` stores them separately. So the number can be smaller than the one in the header, which counts them.
- **Other generated files count.** The app cannot recognise them. Add them to `diff.ignore`.
- A binary file has size 0.

**PR size buckets:**

| Bucket | Changed lines |
| --- | --- |
| XS | 1 to 50 |
| S | 51 to 200 |
| M | 201 to 500 |
| L | 501 to 1,000 |
| XL | more than 1,000 |

I use lines and not files, because one file can have 2 or 900 changed lines. The dashboard calculates the bucket, and the database does not store it. So we can change the limits later. The size is that of the approved revision, or else of the last one.

### 3.5 Unique lines

A line is one of: PR, file, side, and line number.

- **Old and new side are different lines.** Deleted line 12 and added line 12 are two lines. Comments and Flows use the same rule (`flows/step-lines.ts`, `lineKey`).
- **Only changed lines count.**
- **A line that is done in both modes counts one time.**
- **After new commits, I follow your rule**: file name and line number. It has a known fault. When new code moves line 40 to line 45 and you mark the file again, it counts two times. The stored `head_sha` allows a better rule later.
- A renamed file uses its new name for both sides.

`ranges` stores this as a short list, such as `[["src/cart.ts","new",12,18,4]]`. The last number is the importance. It has no code.

### 3.6 Importance

- **A file and a step have the highest score of their changed lines.** The app itself also counts a score on an unchanged line (`fileImportanceMap`), so its label can be higher. Here an unchanged line has no size, and thus no importance.
- **Charts must not compare this highest score between the modes.** A large file almost always has one critical line. So Layers would look more important only because its diffs are larger. The charts count **lines for each score**.
- **Important** means High or Critical, as in the tab "Other important changes".
- **When you change a score**, later events have the new score. Old events keep the score that you saw then.
- **When the scores are not ready**, the field is empty. When they come, the app fills the empty fields of this PR and revision, for views, marks and sent comments. An approval keeps what was true at that moment. Flows that are out of date get no scores, because the scores are for other lines. This matters for a fair test: you can start Layers at once, but Flows needs minutes to build. Without this rule, mostly Layers would have empty scores.

### 3.7 Flows and Grouped flows

The flag `grouped-flows` gives Flows a second view. Flows that share steps are then one path, and each step is there once.

- **`mode` stays `flows`.** `flows_view` keeps the two apart, on each event with this mode: views, time, marks, chats, comments and the approval.
- **The flag changed during a review** is no `mode_changed`. The open step stays, so there is no new view. Later events have the new value, and the time before the change keeps the old one.
- **`flows_view` is what the flag says.** While a build runs, the app does not group yet. Then the value is `grouped`, and `group_id` is empty.
- **The large path behind the Graph button** has `place = graph`, as the old graph. `flows_view` keeps them apart.

Two fields of `section_viewed` and `time_spent` say where in Flows you were:

| You look at | `group_id` | `flow_id` |
| --- | --- | --- |
| The path of a group | The group | Empty |
| One flow that you follow in a group | The group | This flow |
| A flow on its own, in both views | Empty | This flow |
| Other important changes | Empty | Empty |

**A step that several flows share:**

- One action is always one row, and never one for each flow. `flow_id` is the flow that you read, and not each flow that has the step. The path of a group is no single flow, so the field is empty there.
- A mark belongs to the step. So `section_marked_done` has no flow. One mark counts in every flow that has the step.
- A flow is done when each of its steps is done. So one mark can finish several flows at once. `flows_done` of `pr_approved` counts all of them.
- A group is never counted as a flow.

**Opened again.** A file or a step is opened again when its code was on the screen for a second, then other code, and then it again, in the same PR. The same file in Layers and in Files is one file, and the same step in both views of Flows is one step.

- **Again:** you came to known code with Next, Previous, a list, or another flow.
- **Look:** you went there from a card, a name or a link, or you came back from such a look. Back is always here. The app knows this only in Flows. In Code, each repeat is in the first number.
- **Not counted:** the code that the app opens at the start of a run, an open test, a file with new commits, and a new build of the flows. Code that you saw in Code and then in Flows is also no repeat.
- The time of a repeat is the active time on the code until you leave it. A chat in the middle is not in it.

## 4. Time

**Active time** counts only when all three are true:

1. The tab is visible (`document.visibilityState`).
2. The window has the focus (`document.hasFocus()`).
3. You moved the pointer, turned the wheel, touched, or pressed a key or a button in the last 2 minutes. The event `scroll` does not count, because an answer that comes in scrolls the chat by itself.

| Case | What happens |
| --- | --- |
| Tab hidden, or another window in front | The time stops at once. |
| You read code beside your editor | The time stops, because the browser has no focus. This is too low, and I accept it. |
| You walk away | It stops after 2 minutes. So each break adds at most 2 minutes. |
| Several tabs or PRs | Only one window has the focus, so no second counts two times. |
| Laptop asleep | The browser counts once each second. One count can never add more than 2 seconds. |
| App or browser closed in the middle | At most the last 15 seconds are lost. |
| Dashboard or Settings open | The time stops. |

**Chat and review never overlap.** Each second has one place. It is `chat` when your last press, key or wheel was in the agent panel. Else it is what is on the screen. Chat also ends when the panel closes, or when a link in the chat opens code. A pointer that only moves changes nothing. An open panel alone is not chat time. So chat, diff, graph, overview and one pager together are the time in reviews.

**Waiting** is its own place. It counts when the screen has nothing to review:

- Flows before the first flow is there, also before you press Create. A build that is ready and has no step is waiting too.
- The one pager before it is ready.

Layers has no waiting, because the diff is there while the layers are made.

**Time to approval:**

- It starts at the first `diff_viewed` or the first `section_viewed` with `full` of the PR.
- It ends at the first `pr_approved` with `source = app`.
- It is the sum of all active time between them, over all visits. Chat is in it. Waiting is not in it.
- The dashboard also shows the clock time. One night between two visits makes it useless for a comparison.
- An approval with no opened code has no time. The dashboard lists it as "approved without opening".

## 5. Fair comparison of Layers and Flows

### 5.1 Layers, Flows, Grouped flows or mixed

The group comes from your active time on code (`place` is `diff` or `graph`), from the first view to the first approval. Without an approval, it is until the last activity.

| Group | Rule |
| --- | --- |
| **Layers** | At least 80% of this time in Layers or Files |
| **Flows** | At least 80% of this time in Flows, with each flow on its own |
| **Grouped flows** | At least 80% of this time in Flows, with the view of grouped flows |
| **Mixed** | All other PRs |
| **No group** | You approved it, but you opened no code. It is in a list of its own. |

- 80% and not 100%, because Flows sends you to Code for changes that no flow has. A short look there is a part of Flows.
- Chat time does not count for the group.
- **A very short review keeps its group.** It stays in the charts of its size bucket. Without the fastest small reviews, the result would be wrong. A PR with less than 1 minute on code has a hollow dot, so that you can recognise it. The number of these PRs is beside the number of the group.
- The filters never change the group. It always uses the full history of the PR.
- Mixed has its own column. It is never in another group. It shows which mode came first, and the part of each mode. A PR with both views of Flows and less than 80% in one of them is Mixed.
- **Flows together** is a switch. It puts both views in one group, "Flows (both)", before the 80% rule. So a PR with 50% in each view is then in this group. It is there only when the range has both views.
- A group with no PR in the range is not on the page.

### 5.2 What can make the comparison wrong

| Problem | What I recommend |
| --- | --- |
| **You choose the mode yourself.** You may take Flows for hard PRs. No query can repair this, so a chart can show a difference between the PRs and not between the modes. | The comparison always shows who is in each group. See below. |
| **One PR in both modes.** The second time is faster, because you know the code. | The mixed group. Only the first approval counts. |
| **PR size.** | Compare only inside a size bucket. |
| **Difficulty.** Size does not say how hard a PR is. | Show important lines and number of files of each group. If they are different, the page says so. |
| **Your own PRs.** You know the code, and GitHub does not let you approve them. | `is_own`. They are not in C1. A switch can leave them out of all charts. |
| **Small diffs are fast by definition.** | Time per changed line (C7), and time for the full PR. A section does not count the time to choose the next one, but the full PR does. |
| **A large file is opened, but not read to its end.** This makes Layers look more complete. | `scroll_share`, and "done without reaching the end" in C9. |
| **Flows is new for you.** The first reviews are slower. | Use the time filter to leave out the first 10 PRs in Flows. |
| **Flows costs time before you start.** A build took about 4.3 minutes for a large PR (`specs/flows/features.md`, X7.1). | It is not in the time to approval, as you asked. G11 shows it, so that it is not hidden. |
| **You read the one pager first.** | C8 shows the overview time of each group. |
| **Fast approval is not a better review.** | The quality table C9 is beside the speed charts, and not on another page. |
| **You finish in the remote.** | `source = remote`. The app sees it only when you open the PR again, and does not know when it happened. So it counts in G1 and never in C1. |

**Who is in each group.** This table is always above the charts of the comparison. Nobody can close it.

| For each of Layers, Flows and mixed | Value |
| --- | --- |
| PR size | Median of changed lines |
| Important lines | Median of changed lines with High or Critical, and their part of the PR |
| Files | Median of changed files |
| Own PRs | Part of the group |

- Below it is one plain sentence when Layers and Flows differ: "The Flows PRs are larger: 420 changed lines against 150. A difference in the charts can come from this."
- Two groups differ when one median is more than 1.5 times the other, or when the part of own PRs differs by more than 20 points.
- With fewer than 5 PRs in a group, it says: "There are too few PRs to say how the groups differ." Then each cell has the value of each PR, and the quality table has counts and no percentages.
- Each card with numbers that look like a score has one sentence, such as "The groups have different PRs, so a higher number is no win for a mode."
- **No text on the dashboard says that a mode is better**, faster or safer. It gives the numbers and the number of PRs.

**Three groups beside each other.** Each two groups with at least 5 PRs are compared in the sentence about the PRs. The best two groups decide which advice the page gives, and the text names a group that has too few PRs.

### 5.3 Quality measures

Speed says something only together with these:

| Measure | A bad sign |
| --- | --- |
| Important lines done before approval | Low |
| Important lines never opened before approval. Seen only in a preview is a separate part. | High |
| Done without opening. A card in Flows has a checkbox, and so has the Files list. | High |
| Done without reaching the end of the diff | High |
| Opened again after done, and marks taken away | High: you were not finished |
| Comments sent for each 100 changed lines, and how many are on important lines | Lower in one mode |
| Comments that you wrote in the remote | High: the mode missed something |
| Approval taken back | Any |
| Your own answer about how well you understood it | Low |

**What nobody can measure here:** a bug that you missed. The app never learns about it. So the result can be "faster, with the same coverage and the same number of comments". It can not be "finds more bugs".

### 5.4 How many PRs are enough

| PRs in each mode | What you can read |
| --- | --- |
| Less than 5 | Only dots. No median, no percentage and no conclusion. |
| 5 to 19 | Dots and a median, with the label "early". |
| About 20 | A time that is half as long becomes visible. |
| About 80 | 30% less time becomes visible. |

The last two are a calculation, and not a measurement. They assume that review times differ a lot between PRs of one bucket (a standard deviation of 0.8 on a log scale), with 80% power at the 5% level. After 20 PRs we can calculate them again with your real data.

One PR has many files and sections. So C4 has enough dots much earlier. But 300 dots from 3 PRs are still 3 PRs. The chart shows both numbers.

## 6. Storage

### 6.1 What I recommend

- **Bun's own SQLite** (`bun:sqlite`). `AGENTS.md` asks for it. It is in the compiled app.
- **One file for all PRs:** `~/.config/mole-tools/analytics/analytics.db`. It is in its own folder, because SQLite puts two more files beside it. Only your user can read it.
- **7 flat tables, one for each family**, with no relations.

| Option | For | Against |
| --- | --- | --- |
| One table for each event | Each column is always filled | 28 tables. Each question about one PR must read many of them. |
| **One table for each family** | Events that are used together are together. Layers and Flows are in one query. | Some fields are empty for some events. |
| One table with a JSON field | Never a change of the schema | Nothing checks the fields, and each query is harder to read. |

### 6.2 What I measured

I tested a small program outside the repo, with Bun 1.3.14 on macOS 15.6. The source version and the compiled version gave the same results.

| Test | Result |
| --- | --- |
| SQLite version | 3.43.2, with JSON functions |
| 4 processes that each write 2,000 rows at the same time | All 8,000 rows are there, and no write failed |
| One write | 0.02 ms normally, 1.3 ms at the 99th percentile, 120 ms in the worst case |
| 200,000 rows | 73 MB. One query over all rows takes about 100 ms. |

### 6.3 A review must never break or slow down

- An action never waits for analytics. The server answers first. Events go in a list in memory, and one write each second saves them.
- The function that records an event never throws.
- SQLite waits at most 50 ms for another process. The server of this review stands still during that wait, so it must be short. If the file is still busy, the events stay in the list, and the next try comes later each time, up to 30 seconds. The list has at most 1,000 events. Then the oldest are dropped and counted.
- If the file cannot be opened, analytics is off for this run. There is one line in the log, and the dashboard says so.
- The browser sends events in groups, and without waiting. When the page closes, it uses `sendBeacon`. After 3 errors it stops.
- At the end of the CLI, the server saves the rest.

### 6.4 Several processes and versions

- Each open review is its own process. SQLite's WAL mode lets them write to one file. The test above shows it.
- `PRAGMA user_version` has the version of the schema. A new version only adds tables or empty columns. It never renames or removes one. So an older mole-tools can still write to a newer file.
- A run from source (`bun run dev`) writes to `analytics-dev.db`. So tests do not get in your real data.

### 6.5 Size, delete and export

- I estimate 600 events for each PR. With 3 PRs on each of 230 days, this is about 410,000 rows, or 150 to 200 MB in a year. This is an estimate. The size of `ranges` is not in the test.
- Nothing is deleted by itself. The dashboard shows the size of the file.
- **Delete:** all data, or the data of the PRs in the filter. Both ask first.
- **Export:** a copy of the database. A checkbox replaces all names with numbers, so that you can share it.

### 6.6 Private text

All data stays on this computer. No code sends it anywhere. The routes need the token of the run, like all others.

| Field | Store it? | Reason |
| --- | --- | --- |
| PR name | Yes | The PR filter needs it. |
| File names | Yes | Unique files and lines need them. |
| Layer name | Yes | You asked for it, and "swept in" needs a name to be useful. |
| Chat name | **No** (decided) | It is the first 48 characters of your message. No number uses it. `chat_id` finds the name in the review folder. |
| Agent comment | **No** (decided) | It is the full text of a comment. The length, the result, and if you sent it are enough for the numbers. |
| Text of messages and comments, code, names of people | Never | No number needs them. |

The review folder already has more private text than this. The difference is that this file has all PRs together, and that you may want to export it.

**Who records?** mole-tools is public, so there is a feature flag `analytics`, which is off at first, like `one-pager` and `flows`. When it is off, there is no file, no event and no icon.

## 7. Dashboard

The icon button is in the header, directly left of **Open in GitHub / GitLab** (`MrHeader.tsx`, `data-header-actions`). It opens the dashboard over the full screen. The review stays as it was behind it. Escape closes it.

The dashboard shows all PRs, and not only the open one. The charts are small SVG components. The app has no chart library, and these charts do not need one.

```text
+--------------------------------------------------------------------------------+
| Review analytics      [Last 90 days v]  [All PRs v]  [This PR]   Export  ...  X|
+--------------------------------------------------------------------------------+
| PRs reviewed  PRs approved  Lines done   Files done  Comments  Time in reviews |
|     24             19         6,210         143         31          14 h 20 m   |
|                 2 in remote  7,900 opened  171 opened           chat 2 h 10 m   |
+---------------------------------------+----------------------------------------+
| Importance reviewed (lines)           | View time per file, in Layers          |
| Critical ##########-- High ####### .. | |  #                                   |
|                                       | |  # # #  #                            |
+---------------------------------------+----------------------------------------+
| View time: Overview | One pager       | Agent: chats, sent, received, tags     |
+---------------------------------------+----------------------------------------+
| LAYERS BESIDE FLOWS      Layers 8 PRs  |  Flows 7 PRs  |  Mixed 4 PRs           |
| Early: 20 PRs in each mode are needed.   [ ] Files apart  [ ] Without my PRs    |
|                    Layers    Flows    Mixed                                     |
| Changed lines         150      420      310                                     |
| Important lines   30 (20%) 130 (31%) 90 (29%)                                   |
| Files                   6       14       11                                     |
| My own PRs            25%       0%      25%                                     |
| The Flows PRs are larger: 420 changed lines against 150.                        |
| A difference in the charts can come from this.                                  |
+---------------------------------------+----------------------------------------+
| Time to approval, by PR size          | Time per changed line, by PR size      |
|      Layers   Flows                   |      Layers   Flows                    |
|  S    o o|o    o|oo                   |  S    oo|o     o|o                     |
|  M    o | o o  o o|                   |  M    o|oo     |oo                     |
+---------------------------------------+----------------------------------------+
| Time to done against diff size        | Quality before approval                |
|  min |   .  x                         |                     Layers Flows Mixed |
|      | . x  .                         | Important done        71%   83%   78%  |
|      +--------- lines                 | Important not opened  12%    4%    6%  |
+---------------------------------------+----------------------------------------+
```

### 7.1 Filters

This is decided. The filters are for the full dashboard, both parts.

- **Time:** Today, last 7, 30 or 90 days, this year, all time, and a custom range with two dates. The start is "last 90 days". Days are in your local time.
- **PR:** all, one, or several. Each option shows the name, the number and the repository. The search looks in all three. **This PR** is a shortcut to the open one.
- **Together:** both must be true. A PR with no data in the range is gray in the list, and does not disappear.
- **How long they stay:** after you close the dashboard, and after a reload. The next run starts new. The reason is technical: each run has another port, so the browser sees it as another site. A filter that you forgot would also give wrong conclusions.

**A review that crosses the edge of the range** needs two rules:

| Numbers | Rule |
| --- | --- |
| General part: counts and time | Only what happened in the range |
| G1 approved, and all of Layers beside Flows | The PR is in the range when its review **ended** in the range. Then its full review counts, also from before the range. |

A review ends at its first approval, or else at its last activity. Half a review would give a wrong time to approval. The page says this in one line.

**When you select one PR**, a comparison of groups makes no sense. Then the second part changes:

- It says: "This PR is in Mixed. Your time on code: Flows 62%, Layers 38%. A comparison of the modes needs more PRs."
- C4 stays, because one PR can have files and sections.
- C7, C9 and C11 show the values of this PR, beside the median of all PRs of its size.
- The charts by PR size are hidden.

With 2 or more PRs, the normal rules for few data apply.

### 7.2 General part

"Done" and "viewed" have the meaning of [3.1](#31-viewed-and-done). With no data, each tile shows a dash and one sentence, such as "No comments in this range". A dash is not zero.

| ID | Number | How it is calculated | Events | With few data |
| --- | --- | --- | --- | --- |
| G1 | PRs reviewed and approved (asked) | Reviewed: PRs with at least one file or section **done**. Approved: PRs whose last approval was not taken back. Those in the remote are separate. | `file_marked_done`, `section_marked_done`, `pr_approved`, `pr_unapproved` | The number |
| G2 | Unique lines reviewed (asked) | Different lines in `ranges` of what is **done**. Opened lines beside it. | `done_events`, `view_events` | The number |
| G3 | Unique files reviewed (asked) | Different files that are **done**, for each PR. Opened files beside it. | `file_marked_done`, `view_events` | The number |
| G4 | Importance reviewed (asked) | Unique **done** lines for each score, as a part of all scored lines | `done_events`, `importance_generated` | Bars with their number of lines |
| G5 | View time per file in Layers (asked) | Sum of active time for each file and PR, in mode `layers`. A switch adds `files`. | `time_spent` | Dots for less than 20 files |
| G6 | View time of Overview and one pager (asked) | Sum for each PR, as two histograms | `time_spent` | Dots for less than 20 PRs |
| G7 | Comments added (asked) | Comments **sent**. Beside it: opened, and how many came from a chat. | `comment_events` | The number |
| G8 | Agent chats and messages (asked) | Chats with at least one message, messages sent, and answers received | `chat_events` | The number |
| G9 | Time in agent chat (asked) | Sum with `place = chat` | `time_spent` | The number |
| G10 | Time in reviews (asked) | Sum of all places without `waiting`, and for each PR | `time_spent` | The number |
| G11 | Making layers, scores, flows and one pagers (proposed) | Median time and number of failures of each kind, and time that you waited | `generation_events`, `time_spent` | Each run as a dot |
| G12 | Finished in the remote (proposed) | PRs opened there, approved there, and comments that you wrote there | `pr_opened_in_remote`, `pr_approved` | The number |
| G13 | Use of the tools (proposed) | Tagged lines and files, one pagers made and edited, panel opened, docked or floating | `line_tagged`, `file_tagged`, `one_pager_generated`, `chat_toggled`, `chat_mode_changed` | The number |

G13 is there because you asked for these events, and no other number uses them.

### 7.3 Layers beside Flows

All charts use the groups of [5.1](#51-layers-flows-or-mixed). Each group shows its number of PRs. A chart by PR size shows each PR as a dot, with a line for the median. I recommend this and not bars: with 3 PRs in a bucket, a histogram shows a form that is not there. From 20 PRs in one bucket, it becomes a histogram. A median needs 5 PRs in one bucket and one group. Each chart says in which sizes both sides have one, because only those can be compared.

An empty bucket says "no PRs". When only one mode has data, the chart shows it, and says that there is nothing to compare.

| ID | Chart | How it is calculated | Events |
| --- | --- | --- | --- |
| C1 | Time to approval by PR size (asked) | Active time of [section 4](#4-time). Clock time in the tooltip. | `time_spent`, `view_events`, `pr_approved` |
| C2 | Lines reviewed by PR size (asked) | Unique lines **done**, as a number and as a part of the PR | `done_events`, `pr_opened`, `pr_synced` |
| C3 | Importance reviewed (asked) | Unique **done** lines for each score, as a part of the lines with this score | `done_events`, `importance_generated` |
| C4 | Time to done against diff size (asked as "time to viewed") | One dot for each file (Layers) or step (Flows) that is **done**. Across: its changed lines. Up: its active time before the mark. Two lines show the median. | `time_spent`, `done_events` |
| C5 | Agent chats by PR size (asked) | Chats with a message, and messages sent, for each PR | `chat_message_sent` |
| C6 | Comments by PR size (asked) | Comments **sent** for each PR, and for each 100 changed lines | `comment_sent` |
| C7 | Time per changed line (decided) | For the PR: active time to approval, divided by its changed lines. For an item: the time of C4, divided by its lines, in groups of equal diff size. | `time_spent`, `done_events`, `pr_approved` |
| C8 | The groups (decided: mixed) | PRs in Layers, Flows and mixed, with the number of very short ones, and the PRs with no group. For each: the table of [5.2](#52-what-can-make-the-comparison-wrong), overview time, changes of mode, and which mode came first. | `time_spent`, `mode_changed`, `pr_opened`, `importance_generated` |
| C9 | Quality before approval (proposed) | The measures of [5.3](#53-quality-measures) | Almost all |
| C10 | How well you understood it (decided) | The answers from 1 to 5, as dots | `review_rated` |
| C11 | Code that you opened again (asked) | For each group: repeats as a part of all openings, and their part of the time on code. Looks and Back have their own two rows. See [3.7](#37-flows-and-grouped-flows). | `section_viewed`, `diff_viewed`, `time_spent` |

**About your hypothesis in C4.** "Smaller diffs are faster" will be true in each mode, and says little. The useful question is: at the *same* size, is a section faster than a file? And is the full PR faster? C4 and C7 together answer this.

**Step in C4:** a step with open tests uses the size of both, because they share one screen.

## 8. Gaps and conflicts

**What cannot work as you described it:**

1. **"Viewed" had two meanings.** Solved by your decision.
2. **"Diff viewed" and "Section viewed" are the same action in Flows.** Your "Diff viewed" also has the size of a section. Two rows for one action would count it two times. So Layers and Files write one, and Flows writes the other.
3. **Layer marks disappear.** **Refresh** always makes the layers again, also with no new commit (`ui/review-refresh.ts`). New layers start without marks. So "Layers viewed" at the approval can be 0 of 6, although you marked all of them before. The events still have the old marks.
4. **"Tagged sections" do not exist.** In Flows you can tag a line, a range or a file. The event has these.
5. **An approval in the remote has no time.** The app only sees that it is there, when you open the PR again. If you never open it again, the app never knows.
6. **The importance bar is unfair to Flows.** It counts only complete files. In Flows, a file is complete only when its last step is done. So I store the bar because you asked for it, and compare the modes by lines.
7. **The approval can be for newer code.** The app approves the newest commit of the PR, and not the one that you reviewed (`approveMr`). `was_out_of_date` is true only when the app already knew about new commits.
8. **If the host approves, but then does not answer, the app shows an error.** The approval is found at the next read. The build must then store it with `source = app`.
9. **"isEdit" of the one pager has two readings.** I use it for a change by a chat. **Regenerate** is `is_regenerated`.
10. **The files of a step can be more than one.** Your list has one file name. `file` is the first one, and `files` has all.
11. **Open is not read.** `scroll_share` helps, but the app cannot know what you read.
12. **A PR without marks looks not reviewed.** If you never use the checkbox, "done" is zero. "Opened" is beside it for this reason.
13. **Comments in the remote** are counted only when the app loaded the discussions, and for your own user name.

**Private text:** two fields of your list are not stored: the chat name and the agent comment. You decided this.

## 9. Build order

Each slice works alone, and is behind the flag `analytics`. Slices 1 to 4 collect data. All tests use a database in a temporary folder and invented PRs. No test uses a real agent or a real host.

| # | Slice | Tests |
| --- | --- | --- |
| 1 | **Store and server events.** The flag, the 7 tables, the list in memory, and the PR and generation events. The table and the event type of `review_rated` are there from the start. | Write and read. The same ID two times. A file that cannot be opened: the review works. Two processes write at once. An old schema. One event for a run with two tabs. The compiled app writes a row. |
| 2 | **Viewed and done.** What is on the screen, Files as a mode, and the three marks. | One table of cases: reload, second tab, hidden Code, closed large file, graph, hover again, saved place, same file again. Each must write nothing. Then each case that must write one row. |
| 3 | **Time.** Active time, waiting, chat, and the scroll share. | A false clock: hidden, no focus, idle, sleep, closed page, two tabs. The sum of all places is the total. |
| 4 | **Chat and comments.** | Each route with a false agent and a false host: accepted, refused, stopped, failed. |
| 5 | **Dashboard, general part.** The icon, the filters, G1 to G13, export and delete. | Each number as a pure function, with a small invented set and a result by hand. A review that crosses the edge. No data. Browser check at 1280 and 1728 pixels, in both themes. |
| 6 | **Layers beside Flows.** The groups, C1 to C9, and the rules for few PRs and for one PR. | Groups at 79%, 80% and mixed. A review of 20 seconds keeps its group. Own PRs. The sentence about groups that differ. Approval in the remote. One PR selected. |
| 7 | **The question after an approval**, and C10. | Answer, close, and approve two times. |
| 8 | **Grouped flows.** `flows_view`, `group_id`, `opened_by`, the fourth group, **Flows together** and C11. | The flag off, on, and changed during a PR. One flow of a group. A step of several flows. A return to a step. A flow that is alone. Other important changes. Looks and Back. |

**Start to collect after slice 3.** Data without time cannot answer your question.
Documents in the same PR: an ADR for the storage, the new words in `CONTEXT.md`, and a part in the README that says what is stored and where.

**The branch.** This branch has the commits of `danieloxer14/flows-merged`, which is on top of PR #210. Each of these will probably be one squashed commit on `main`. Then Git does not know that `main` has this work already. So do not merge or do a normal rebase. When both are on `main`, move only the commits of this branch:

```sh
git fetch origin
git rebase --onto origin/main danieloxer14/flows-merged danieloxer14/analytics
```

The second name must be the newest commit of Flows that this branch has. The rebase leaves out the merges, so the small conflicts in the flag list and the README come one more time.

## 10. Assumptions that I settled

- Files is its own mode in the data, and is with Layers in the comparison.
- The flag `analytics` is off at first.
- Idle starts after 2 minutes. A view counts after 1 second.
- A group needs 80% of the time. The size buckets end at 50, 200, 500 and 1,000 lines.
- Files that `diff.ignore` hides do not count.
- There is no data from before the first release with analytics. I do not make events from old review folders, because they have no time.
- The dashboard is in English, as the rest of the app, and only for this computer.

## 11. What the build changed

The code proved some points of this report wrong, or too rough. Each one is corrected in its own section.

| Point | Before | Now |
| --- | --- | --- |
| `pr_opened` | No approval | `is_approved`, to know if an approval in the remote is new |
| `layer_marked_done` | `swept_files` | `layer_files`, so that later scores can fill the numbers |
| `was_opened` | Not defined | All changed lines of the item were shown |
| Same file again | Same file | Same file and same revision |
| Highest score | Also unchanged lines | Only changed lines |
| Signs of activity | Scroll | Wheel and touch, because a chat scrolls by itself |
| Waiting | Only while the agent works | Also before you press Create |
| Time of one file in Layers and in Files | Not defined | Two visits, because they are two modes |
| Wait for a busy file | 250 ms | 50 ms, and then a later try |

The dashboard also changed some points:

| Point | Before | Now |
| --- | --- | --- |
| Median | From 5 PRs in a mode | From 5 PRs of one size in one group. The first readers compared 58 seconds of small PRs with 77 minutes of large ones. |
| C7 for files and steps | A chart of its own | A table beside C4, with the same sizes |
| Scores that come after a fast approval | Not defined | They count, because they are about the code of the PR |
| Seen only in a preview | A part of all important lines | A part of those that were never opened, and only for PRs with Flows |
| Files as its own group | Not defined | A PR of Layers / Files is in the tab that has more of its time |
| Time axes | Not defined | Each step is a factor, because review times differ by a factor |
| End of a PR with no approval | Its last activity | The same, and its last visit counts in full |

Grouped flows came after the first build. It changed these points:

| Point | Before | Now |
| --- | --- | --- |
| Groups | Three | Four, with **Flows together** to make one of two |
| `flow_id` | Each open step has it, and only `section_viewed` | Empty for the path of a group, and also in `time_spent` |
| The same step in another flow | One visit | Two visits, because `time_spent` has the flow. It is still one view. |
| "Both sides have a median" | Code and Flows | Any two groups, without Mixed |
| Groups with no PR | An empty column | Not on the page |
| Version of the tables | 1 | 2. No release had version 1. |

The question after an approval is written by the browser, with `POST /api/analytics` as the other events of the page. It is not asked again for the same approval. Another approval after **Unapprove** is a new question, and the last answer counts.

Two limits stay. A press with the middle mouse button on the link to the remote gives no event. The time of a hover starts when the preview opens, and not when the pointer arrives.

## Appendix: References

All are in this repository, at commit `3b6faf2`.

| Source | Used for |
| --- | --- |
| `src/features/review/routes.ts` | Server triggers: state, progress, layers, importance, one pager, approval, sync, chat, comments |
| `src/features/review/setup.ts` | Start, `--refresh`, and marks that a sync removes |
| `src/features/review/state.ts`, `store.ts`, `paths.ts`, `server.ts`, `index.ts` | Saved state, folders, and start and end of a run |
| `src/features/review/layers.ts` | New layers start without marks |
| `src/features/review/importance.ts`, `importance-ledger.ts`, `ui/importance.ts` | Scores, the progress bar, and changed scores |
| `src/features/review/chat.ts`, `chat-tags.ts`, `comment-from-chat.ts`, `explain.ts` | Turns, entries, tags, and comments from a chat |
| `src/features/review/flows/` (`route.ts`, `job.ts`, `viewed.ts`, `coverage.ts`, `step-lines.ts`, `schema.ts`) | Builds, marks, steps and lines |
| `src/features/review/ui/main.tsx` | Mode, open file, tags and drafts |
| `src/features/review/ui/components/` (`LayerPane.tsx`, `MrHeader.tsx`, `DiffView.tsx`, `ChangedFiles.tsx`, `IconButton.tsx`, `OverviewPane.tsx`) | Controls in Code, Overview and the header |
| `src/features/review/ui/flows/` (`FlowsPage.tsx`, `place.ts`, `use-place.ts`, `pointing.ts`, `Preview.tsx`, `StepTests.tsx`, `LinkedSteps.tsx`) | The open step, hovers and the saved place |
| `src/features/review/ui/use-agent-panel.ts`, `ui/review-refresh.ts`, `ui/diff/use-collapsed-diff.ts` | The panel, Refresh, and closed diffs |
| `src/adapters/git-host/gh.ts`, `glab.ts`, `src/ports/git-host.ts` | Approval and comments on the host |
| `src/shared/feature-flags.ts`, `src/adapters/config/loader.ts`, `src/shared/diff.ts` | The flag, the data folder, and `diff.ignore` |
| `specs/flows/features.md`, `architecture.md`, `plan.md` | Behaviour of Flows, build time and limits |
| `CONTEXT.md`, `AGENTS.md`, `docs/adr/0005`, `0009`, `0010` | Words, the rule to use `bun:sqlite`, and the rules for agents and processes |
| SQLite test, 2027-01-01 | The measurements in 6.2. A throwaway program, not in the repository. |
