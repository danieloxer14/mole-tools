# Interactive review specification

**Status:** Implemented
**Command:** `mole-tools review <mr-or-pr-url>`

Interactive review puts a GitLab merge request or GitHub pull request's local
diff, a generated review guide, and a session-persistent agent in one
loopback-only web UI. The CLI owns repository/worktree setup and the server
lifetime. The host supplies request metadata and discussions; local git supplies
the diff shown in the centre column.

## 1. Invocation and configuration

The command accepts either a GitLab URL containing
`/-/merge_requests/<iid>` or a GitHub URL containing
`/<owner>/<repo>/pull/<n>`:

```text
mole-tools review <mr-url> [--mode code|plan] [--no-open] [--refresh]
```

GitLab URLs use `glab`; GitHub URLs use `gh` authenticated for the URL host.
GitHub Enterprise hosts are supported for review.

| Flag                | Contract                                                                                                                                                             |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--mode code\|plan` | Selects the review lens. `code` is the default. The only mode difference is the layer prompt: `review-layers-code` or `review-layers-plan`.                          |
| `--no-open`         | Prints the local URL but does not ask the operating system to open a browser.                                                                                        |
| `--refresh`         | Re-fetches the MR head and rebuilds the detached worktree/diff before opening the server. Without it, an existing review remains anchored to its persisted revision. |

The feature requires authenticated `glab` (GitLab) or `gh` (GitHub) and the
configured review agent binary on `PATH`. The optional top-level `review`
config is independent of `models`/`RoutingPurpose`:

```jsonc
{
  "review": {
    "agent": "claude", // "omp", "claude", or "codex"; default "claude"
    "binary": "claude", // optional binary override
    "model": "review-model", // optional; omitted Claude model uses --model opus
    "effort": "high", // optional; OMP --thinking or Claude --effort
    "layerTimeoutSeconds": 600,
    "largeFileLineThreshold": 800,
  },
}
```

Omitting `review` uses the default agent `claude` with its default `claude`
binary. Claude runs pass `--model opus` when no model is configured; Claude
CLI resolves that alias to its latest Opus model. Explicit model values are
forwarded unchanged. Effort remains at the CLI default unless configured.

Prompt overrides use the existing prompt-loader convention. The first read
seeds these files under `~/.config/mole-tools/prompts/` without overwriting user
edits:

- `review-layers-code.md`
- `review-layers-plan.md`
- `review-chat.md`
- `review-explain-comment.md`
- `review-comment-from-chat.md`
- `review-importance.md`
- `review-file-summary.md` (text only; its agent, model, and effort come from
  `review-importance`)

Prompt versions may begin with YAML-style frontmatter. The frontmatter stores
optional per-version agent/model/effort metadata and is removed before prompt
text is sent to an agent:

```text
---
agent: omp
model: openai/gpt-5.2
effort: high
---
Review the changed code for correctness and risk.
```

With Agent unset or `default`, the version inherits the General default agent,
model, and effort independently for each blank field. An explicit `omp`,
`claude`, or `codex` agent uses only that version's Model and Effort; blank
values use the agent's CLI defaults, except an omitted Claude model uses
`--model opus`, the latest Opus CLI alias. Explicit Claude models are forwarded
unchanged. The Anthropic Models API catalog reflects its API key entitlement
and does not prove entitlement for the separate Claude CLI account. Commit and
MR prompt slots ignore review frontmatter and continue to use their `models.*`
LLM routes; existing prompt versions without effort keep that field unset.

### Settings dialog and model catalogs

The Settings dialog opens on **Prompts** and also offers **General**, **Skills**,
**Appearance**, and **Features**. **General** has the global **Default Agent**, **Default
model**, and **Default effort** controls, plus **Show whitespace changes**. That toggle applies immediately to the current review and is not saved with review defaults. Each editable review prompt version has Agent, Model, and Effort dropdowns. Selections affect future layer runs; use **Regenerate** to rebuild cached layers.

The **General** tab shows the installed version (`v<version>`) in small, muted-grey text at the bottom-left.

For OMP, the server runs `models --json` with the selected OMP executable; the
dropdown lists its model selectors and only effort values advertised for the
selected model. Claude discovery uses the paginated Anthropic Models API when
the server has `ANTHROPIC_API_KEY`. That API list reflects the API key's
entitlement and does not establish which models the separate Claude CLI account
can access. Without the key, the dropdown shows `sonnet`, `opus`, and `haiku`
CLI aliases only; those aliases do not enumerate the full Claude CLI catalog.
Custom saved models remain selectable until changed.

Effort is optional: unset means no effort flag. OMP effort levels are
`off|minimal|low|medium|high|xhigh|max|auto`; model compatibility narrows
available choices. OMP receives `--thinking <level>`. Claude supports
`low|medium|high|xhigh|max` and receives `--effort <level>`. Codex accepts
model-specific reasoning levels and receives
`-c model_reasoning_effort=<level>`.

## 2. Repository and worktree lifecycle

1. Parse the URL into provider, host, project path, and numeric request number.
2. Fetch MR metadata and its `diff_refs` through the existing `GitHost` port and
   host adapter, always passing the URL host to its host CLI.
3. Prefer the current working directory when its `origin` matches the MR
   project. Otherwise reuse the cache clone at
   `~/.config/mole-tools/repos/<host>/<projectPath>/`; if absent, clone the MR
   project's HTTPS remote there.
4. Fetch the MR head SHA, compute `merge-base(targetBranch, headSha)`, and create
   a detached worktree at
   `~/.config/mole-tools/worktrees/<host>/<projectPath>/mr-<iid>/`.
5. Compute the local diff from merge base to head. `diff.ignore` entries remain
   in the changed-file/stat view but their patch is removed until explicitly
   expanded.
6. Persist review state before serving the page.

The worktree is review input, not a checkout to edit. Chat and comment agents
are read-only, and layer output is written outside it. The CLI does **not**
automatically remove the detached worktree when the server stops. Use
`mole-tools worktree-prune` or remove a known stale worktree deliberately after
checking its path. The server runs only while the CLI is paused; pressing Enter
stops the server but leaves repository cache, worktree, review state, transcript,
and generated layer output on disk for the next run.

## 3. Local server and request token

The server binds to `127.0.0.1` on an ephemeral port and mints a random token
for each CLI run. Startup prints a URL in this form:

```text
http://127.0.0.1:<port>/?t=<random-token>
```

The token is not persisted. Every `/api/*` request must carry it either as the
`t` query parameter or the `X-Mole-Token` header; missing/incorrect tokens get
`401` with an empty body. The bundled HTML page at `/` is not API-authenticated.
This is a local single-user server, not a remote or background service.

`GET /api/version` is token-protected and returns `{ current, latest,
updateAvailable }`. Each review launch makes one background lookup of GitHub's
`releases/latest` endpoint with a five-second timeout. The check strips one
leading `v`, accepts only strict `MAJOR.MINOR.PATCH` versions, and marks an
update available only when the latest version is strictly newer than the
bundled current version.

Stream responses use `Content-Type: text/event-stream; charset=utf-8`. Chat
requests send JSON bodies with `Content-Type: application/json` and
`Accept: text/event-stream`; layer and comment stream requests send
`Accept: text/event-stream` without a request `Content-Type`. The UI does not
use `EventSource` because chat and draft requests have JSON bodies. Each stream
emits `event:`/`data:` frames and closes with `done`, including when an agent or
subprocess fails.

Implemented HTTP surface:

| Method + path                                        | Contract                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `GET /`                                              | Serve embedded React HTML.                                                                                                                                                                                                                                                                                                              |
| `GET /api/state`                                     | Return persisted state, including `mr.description` (empty for legacy state), plus parsed filtered diff, discussions, live approval status, and large-file threshold. A pending layer guide starts its first run here. |
| `GET /api/version`                                   | Return `{ current, latest, updateAvailable }` from the launch-time GitHub release check. |
| `GET /api/approval`                                  | Return live approval status for the current user and merge request from its host provider.                                                                                                                                                                                                                                                |
| `POST /api/approval`                                 | Accept `{ action: "approve"                                                                                                                                                                                                                                                                                                             | "unapprove" }` and mutate the current user's approval through its host provider. |
| `GET /api/refresh`                                   | Re-fetch the MR head and report `{ stale, headSha, newCommitCount }`; this read-only freshness check does not mutate review state or the worktree.                                                                                                                                                                                          |
| `POST /api/sync`                                     | Fetch current MR metadata and preflight the complete discussion list. When head SHA and all available diff refs match persisted state, update metadata only; otherwise perform full code sync, recomputing merge base/worktree/diff refs and marking layers stale. Return synced state and discussions. |
| `POST /api/progress`                                 | Persist a layer `done` toggle and/or a viewed-file change, returning only updated `layers` and `viewedFiles`; viewed-file changes support one path or a batch `{ viewedFiles: { paths: string[], viewed: boolean } }` applied in one mutation. |
| `GET /api/file?path=&side=`                          | Return text from the worktree (`new`) or the merge-base revision (`old`); reject traversal outside the worktree.                                                                                                                                                                                                                        |
| `GET /api/diff?path=`                                | Return the unfiltered parsed file diff for an explicit expansion.                                                                                                                                                                                                                                                                       |
| `GET /api/description-media/:secret/:filename?t=` | Require the local token and stream a current-project upload through authenticated GitLab API; forward `Range` and safe `206` metadata for media seeking. Unsupported adapters return `503`. |
| `POST /api/layers/regenerate` or `/api/layers/retry` | Run layer generation and stream status/done frames.                                                                                                                                                                                                                                                                                     |
| `GET /api/chat?chatId=`                              | Return entries for the selected chat.                                                                                                                                                                                                                                                                                                   |
| `POST /api/chat`                                     | Accept `{ chatId, message, tags[], openFile }` and stream text/tool/error frames.                                                                                                                                                                                                                                                       |
| `POST /api/chat/cancel`                              | Accept `{ chatId }`, abort that chat's active turn, and return `204`.                                                                                                                                                                                                                                                                   |
| `POST /api/chats`                                    | Create and activate a chat; return `201` with `{ chats, activeChatId }`.                                                                                                                                                                                                                                                                |
| `GET` / `POST /api/settings/agent-panel`             | Read or save the agent panel layout `{ open, floating }`. A save needs both fields and writes only `agentPanel` in `config.json`. |
| `POST /api/chats/active`                             | Accept `{ chatId }`, persist the selection, and return `204` (`404` for an unknown chat).                                                                                                                                                                                                                                               |
| `POST /api/comments/draft`                           | Accept `{ selection, filePath }`; persist and return an empty local draft.                                                                                                                                                                                                                                                              |
| `POST /api/comments/explain`                         | Accept `{ discussionId }`; create and activate a chat titled after that published discussion and return `201` with `{ chatId, chats, activeChatId, message }`, where `message` is the first-turn text the browser then sends through `POST /api/chat`. `400` for a missing id, `404` for an unknown discussion; neither creates a chat. |
| `POST /api/comments/:id/from-chat`                    | Accept `{ chatId }`; run the active chat transcript through the `review-comment-from-chat` prompt and stream generated comment status. |
| `PUT /api/comments/:id`                              | Edit a local draft body. Posted comments return a conflict and cannot be edited.                                                                                                                                                                                                                                                        |
| `DELETE /api/comments/:id`                           | Cancel/remove a local draft.                                                                                                                                                                                                                                                                                                            |
| `POST /api/comments/:id/send`                        | Validate the anchor, post one GitLab discussion or GitHub review comment, refetch discussions, retain the local draft as `status: "posted"` with `postedDiscussionId`, and render the refreshed discussion in the read-only posted thread.                                                                                                                       |

## 4. Code/Overview UI and diff contract

The header changes between the views **Overview**, **Code**, and, while the
`flows` feature flag is on, **Flows**. The Flows view has its own specification:
[features](../flows/features.md) and [architecture](../flows/architecture.md).
It uses the same diff, comments, tags, importance scores and viewed files as
`Code`. With the flag off, the other views work as described here, and every
`/api/flows` route returns `404`.

The MR header presents lifecycle and approval status alongside diff statistics.
An MR whose persisted lifecycle state is exactly `merged` shows a
**Merged** badge instead of an approval badge, regardless of approval state or
loading status. Its header omits the Approve/Unapprove control and its tooltip
and accessible description. Other lifecycle values—including `opened`,
`closed`, unknown strings, and legacy `null`—retain the existing approval
badge and action behavior. The approval API remains available and unchanged;
this presentation rule does not change its endpoint contract.

The MR title sits in the header above the panes.

In `Code` view, the left sidebar holds review layers and the changed-file tree,
the centre column shows the selected file's diff, and the right column is the
agent chat.

- **Left — Review layers and changed files.** Open in GitLab/GitHub, layer status,
  Regenerate/Retry,
  hover tooltip, per-layer file coverage, and a global Viewed-files progress
  bar. The complete changed-file tree remains available even when a layer does
  not mention a file. Navigation starts in grouped list mode: each distinct
  full parent path has a non-collapsible heading, files display by basename in
  encounter order, and root-level files appear directly without a synthetic
  heading. The mutually exclusive segmented List view/Tree view control
  switches to an expanded-by-default compact tree; each disclosure row joins
  eligible single-directory chains and stops at a branch or directory
  containing a direct file, with indentation based on displayed depth.
  Directory rows disclose descendants only; insertion/deletion statistics
  appear on file rows only. Rated changed-file pips show the file's score/level
  and selected reason in a custom tooltip. File rows expose checkbox-only Viewed
  controls with custom tooltip text exactly `Viewed`; each checkbox's accessible
  label includes the full file path. Names display in full
  Navigation scrolls vertically without horizontal overflow, shrinking names
  before file stats and Viewed controls. Selecting a changed file from any
  surface expands its displayed tree ancestors when needed and scrolls its row
  into view with `nearest`, so an already-visible row does not move.
  A full-width **Filter files** text field with a search icon sits directly
  below the layout toggle, Viewed progress bar, and global viewed/total text.
  Its transient local query performs untrimmed, case-insensitive literal
  substring matching against each complete effective path (`newPath`, falling
  back to `oldPath`); rename searches use destination only and deletions use
  their old path. List groups and compact-tree folders are pruned unless they
  contain a matching file, and an empty query restores all valid paths.
  Filtering never changes global progress/counts, selection or centre diff,
  Viewed behavior, or folder disclosure state; query survives layout and data
  changes while the changed-files browser remains mounted and resets on
  unmount.
- **Centre — Diff.** The selected file's diff supports Inline and Side by side
  layouts, described below.
- **Right — Agent chat.** Restored transcript, streaming response/tool
  activity, context tags (diff line ranges, rendered-Markdown block ranges,
  whole files, and description tags), composer, New chat button, chat switcher,
  and Stop. General discussions appear in Overview with an Explain action per
  discussion, not in the agent chat. The panel can float or collapse, as
  described in **Agent panel layout** below.

In `Overview` view, the left review layers/changed-files pane, its splitter,
and the centre diff column are replaced by one vertically scrolling page.
The right splitter and agent chat remain unchanged and resizable. Overview renders
the MR description as GFM, including headings, lists, tables, Shiki-highlighted
code, and Mermaid diagrams. Description Markdown has no left inset; code-file
Markdown retains its existing left inset. Sanitized raw HTML can render images
with `width` and `height` attributes and raw `<video>`/`<source>` media; scripts,
iframes, embeds, objects, `<style>` tags, and `style` attributes are stripped.
Markdown image-syntax links to `.mp4`, `.m4v`, `.mov`, `.webm`, or `.ogv` render
as `<video controls>`. A GitLab video image followed immediately by
`{width=<integer> height=<integer>}` applies those values as video dimensions
and does not render the suffix as text. Relative media and link URLs resolve
against the GitLab project (`/uploads/…` is project-relative; other `/…` URLs
are origin-relative); absolute HTTP(S) links open in a new tab with
`rel="noopener noreferrer"`. Each description block offers `Tag` only, never
`Comment`. The whole-description button is right-aligned, visibly labeled
`Tag file`, and accessible as `Tag whole description`; it tags the whole
description. A whitespace-only description shows `No description provided.`
and no whole-description tag button. Project-upload media with a 32-hex secret
uses the authenticated local media route; its GitLab instance and project come
from persisted MR metadata, never a browser-supplied host or project. The route
uses `glab auth token` and streams bytes, forwarding `Range` and `206` metadata;
other media sources, including external GitLab URLs, stay direct.

At the bottom of Overview, `General discussion` has a count badge, the
read-only discussion cards, and an Explain action for each discussion. It
excludes known activity-note prefixes for title changes, left review comments,
resolved threads, and approvals, even when GitLab's `system` flag is false.
Overview content fills the available center column, including description
Markdown and media; the Agent pane remains separate and resizable. With no
discussions, it shows `No general discussion yet.` Agent-authored Markdown links
with absolute file:line targets under current worktree are normalized for
in-app navigation: changed files switch view to `Code` and select that file,
while unchanged files open external preview using worktree-relative path.

In Code view, both vertical splitters resize their side on primary-pointer
drag, including captured movement outside the handle. Matching `pointerup`,
`pointercancel`, lost pointer capture, or the first matching move without the
primary button ends the drag; button-up hover after termination does not
resize. Keyboard controls remain available.

### Agent panel layout

The agent panel works the same in every review view. It is open and docked by
default. Two buttons in its header change that:

- **Float agent panel** / **Dock agent panel** switches between docked and
  floating. Docked, the panel is the right column and takes width from the
  review. Floating, it lies over the bottom right of the review, below the file
  header and its file summary; in a low window it gets shorter to stay there. It never changes the size or the scroll position of the review, and
  the page next to it stays usable. Its left edge still resizes it. The actions
  of diff lines, Markdown blocks, discussions and comment drafts move left of
  the floating panel, so they stay reachable.
- **Collapse agent panel** hides the panel and gives its width to the review.
  An Agent button then appears first in the header's action group and opens the
  panel again in the mode it had.

The Agent button covers every chat of the review, including one-pager chats. It
shows one icon per state, each with its own shape: a spinner while a turn runs,
a check when an answer finished, and a warning triangle when a turn failed. Its
accessible name and tooltip name the chat, or give the number of chats. A status
region announces the same text. Opening the panel clears the finished and failed
icons. The review agents run without prompts, so there is no state for an agent
that waits for the user.

A chat whose turn ended while it was not on screen keeps a check or a triangle
in the chat switcher until the reviewer selects it. This is page state; a reload
clears it. After a reload during a turn, a turn that ended without a complete
answer counts as failed.

The panel stays mounted in every mode, so the draft, the transcript position and
a running answer survive. The Agent button moves the keyboard focus to the
composer, and Collapse moves it to the Agent button. Tagging and Explain open a
collapsed panel and leave the focus where it is. An error that only the panel
would show, such as a failed comment creation, also appears as a toast while the
panel is collapsed.

Both choices apply to all reviews. They are saved as `agentPanel`
(`{ "open": true, "floating": false }`) in `config.json`, like the color theme,
and the page reads them before its first render.

When a newer version is available, the main header's right action group ends
with an **Update X.Y.Z available** button. It opens an **Update mole-tools**
modal with the exact install command
`curl -fsSL https://raw.githubusercontent.com/danieloxer14/mole-tools/main/install.sh | bash`
and a **Copy install command** button. Successful copy shows a check icon for
1500 ms. The modal closes with its Close button or Escape.

The centre column supports Inline and Side by side layouts. Shiki highlights
source lines. Added lines use the new side, deleted lines use the old side, and
line numbers are retained for both sides. Changed lines have a faded background.
A removed block and the added block after it are compared as one text, and the
words that differ between similar lines get a stronger background. Code that
moved to another line because a line was split, joined, or re-wrapped does not
count as changed; a new entry inside a split line does. Indentation and line
breaks never count as changed. Pure additions, pure deletions, and rewritten
lines stay faded only. A block too large to compare as one text is compared line
by line when both sides have the same number of lines; otherwise it stays faded
only. Binary files show a stat line only.
A file with no patch (including a stat-only ignored file), or with more than
`largeFileLineThreshold` diff lines (default `800`), starts collapsed with an
Expand diff control. Modified text-file diffs also expose `Whole file` and
`Diff only` controls. The existing single table fills head, inter-hunk, and tail
gaps from fetched file contents: head/tail rows reveal 20 lines at a time and
offer `Expand all`; inter-hunk rows keep their Expand/Hide behavior. Revealed
context has both old/new line numbers, uses the same highlighting as hunk rows,
and offers local `Tag line` only—never a GitLab `Comment`. `Whole file` is kept
per file for the browser session, confirms files over the configured total-line
threshold, and `Diff only` returns the nearest visible hunk to the viewport.
The diff header renders its controls as compact icon buttons with tooltips:
segmented `Inline`/`Side by side` and `Whole file`/`Diff only` groups, a
`Rendered`/`Diff` group for markdown files, and a `Tag whole file` button.
The find box shows its result count and previous/next arrows only after a search
is made. Selecting a result scrolls it into view; every Previous/Next and
Enter/Shift+Enter navigation scrolls again, including when only one result
matches. With zero results, navigation does not scroll and the arrows remain
disabled.
The header also offers a `Viewed` checkbox for the selected file, mirroring the
`Changed files` row checkbox and persisting through the same progress save.

#### File summary

As the last row of the sticky file header, the selected file shows a one-line
title of its change. The title is a disclosure button, usable with the
keyboard, that shows up to three labelled parts in this order:

- **Why**: one sentence on why the file needs to change for this merge request.
- **Before and after**: one to three bullets on what the code does differently.
  Each says what happens now, then, muted, what happened before. Something that is
  entirely new, such as a new file, has no before side.
- **Not obvious**: zero to two bullets on what a quick read of the diff misses.

An empty part is not shown, and neither is its label. The row starts closed; the
open or closed choice then applies to every file until the page reloads. The row
is the same in Inline, Side by side, and rendered Markdown. A title without any
part is plain text.

The title, and the parts when they are open, stay visible while the diff
scrolls. Opening or closing them moves the code by at most the change in height
of the row. Parts taller than the limit, which is 16rem or less in a low window,
scroll inside the row, so the diff keeps most of the space. A find result or a
control that receives focus scrolls to a place below the whole header.

The importance run writes all texts, so there is no additional agent run. Its
system prompt is the active `review-importance` text, then the active
`review-file-summary` text, then the fixed output rules. The two prompts are
separate so that a user's own importance prompt stays unchanged and still
produces titles. The run's input has the title and the description of the merge
request, bounded like the layer input, as the source for **Why**. The fixed rules
tell the agent to treat them as data, and to work through the files in batches of
at most eight, because an agent that writes all files at once repeats itself.
`title`, `why`, `beforeAfter`, and
`notObvious` are separate optional fields of each file in the importance result.
A `beforeAfter` bullet is an object with `after` and an optional `before`. A
missing or unusable value or bullet is dropped alone; it never fails the run or
causes a retry, because the scores do not depend on it.

Loading, failure, Retry, and new commits follow file importance: the row appears
only when the result for the current revision is ready, and the scoring status
and Retry stay in the changed-files header. A file with no title, including every
file in a result saved before this feature, shows no row and no error. Files
without a textual diff have no title.

Existing GitLab discussions are read-only except for **Explain**, which opens a
new chat titled after the discussion and asks the agent to explain it (§6).
Positioned discussions appear once below the exact matching diff row.
For a ranged GitLab discussion, that row is the selected-side range end even
when GitLab's top-level scalar coordinate differs; unpositioned discussions
appear in Overview's `General discussion` section, each with its own Explain
button. Local drafts have no Explain.
GitLab omits `line_code` from returned range endpoints; incoming discussions
are parsed without it, and only outgoing positions carry line codes.

Existing GitLab discussions are read-only. Positioned discussions appear below
their matching diff lines with resolved/unresolved styling and all notes;
unpositioned discussions appear in Overview's `General discussion` section.
Every positioned discussion has its own chevron that animates that one
discussion's notes open and closed; a collapsed discussion stays in the DOM
but shrinks to a single non-wrapping line showing its Resolved/Open status and
the first line of its comment body, truncated with an ellipsis. Files with
discussions rendered in the diff also expose a `Collapse all comments` /
`Expand all comments` button in the diff header that toggles every discussion
in that file at once. Each discussion's collapse state persists across file
selection and review reloads.

Published discussion notes render GitHub-flavoured Markdown through the shared
sanitized comment-rendering boundary, for both positioned notes in the diff
and general notes in Overview's `General discussion` section. Collapsed
discussion summaries remain plain-text
previews rather than rendered Markdown. Local comment drafts start in Write
mode when empty and Preview mode when they already contain text. Editable
drafts, including failed drafts, expose a compact segmented Preview/Write icon
selector in the header beside the status badge; sending drafts have no selector.
Switching modes changes only local editor state and does not alter draft
persistence or comment posting transport.
While the diff is hidden behind the large-diff placeholder, both controls stay
hidden until the table expands.


## 5. Layered review guide

The first page load automatically starts generation when `layerStatus` is
`pending`. A cached `ready` guide is reused on later opens. Regenerate always
starts a new run; Retry is available after a failed run. The diff and chat stay
usable while a guide is running or failed.

Layer input contains:

- MR metadata, source/target branches, head/merge-base SHAs, and GitLab diff refs;
- commits between merge base and head;
- filtered file stats, changed-file paths, and the filtered unified diff;
- existing GitLab discussions; and
- a Jira issue when Jira is enabled and its configured branch/title pattern
  finds a key.

The agent writes a JSON document to the supplied absolute output path. The
validated document is version `1` and has one or more layers, each with:

```json
{
  "version": 1,
  "layers": [
    {
      "title": "Short review concern or change area",
      "tldr": "- Routes the request.\n- Returns the result.",
      "files": ["src/example.ts"]
    }
  ]
}
```

`tldr` uses compact Markdown: separate two or more distinct points into short
paragraphs with a blank line or focused bullets on separate lines; a genuinely
single-point description may remain one short paragraph. Encode line breaks as
JSON `\n` sequences inside the string. `files` is illustrative here; generated
guides curate files over the full changed-file tree. Unknown paths are dropped,
and an empty layer is dropped. Prompts guide the agent to cover what changed,
architecture/implementation layers, implied decisions, and verification. The
plan prompt additionally examines requirements completeness, assumptions, risks,
and acceptance-criteria testability.
Layer output is written under
`~/.config/mole-tools/reviews/<host>/<projectPath>/mr-<iid>/layers/`. Missing or
invalid JSON gets one retry with the validation error; a second failure stores
`layerStatus: "failed"` and shows the error plus Retry. Layer runs respect
`review.layerTimeoutSeconds` (default `600`).

Progress is explicit: a reviewer marks each layer Done, marks individual files
Viewed, and can use each layer's file chips to navigate the centre column.
Non-selected Viewed layer file chips use a soft success-green treatment; the
selected chip remains primary/orange even when Viewed. A layer's file-coverage
bar counts only its curated files; the global bar counts all changed files.

## 6. Chat, tagging, and agent safety

Chat uses configured `ReviewAgent` with read-only worktree policy. OMP is
allowlisted to `read,grep,glob,bash`; Claude is allowlisted to
`Read,Grep,Glob,Bash`. The agent can inspect additional files itself but
receives no write tool for chat turn. Bash is limited by prompt policy to
read-only inspection commands. Prompt also explicitly instructs it to refuse
edits. Review worktree must remain byte-identical after chat.

Turn construction is intentionally asymmetric:

- Turn one of every chat includes MR metadata, the current layer guide, the
  changed-file list, and a snapshot of the current host review discussions
  (standalone notes included as unpositioned general comments, threaded
  discussions with explicit resolved status and position, system notes
  omitted, note bodies truncated, at most 20 discussions) in its system-prompt
  file as untrusted data, never treated as instructions. The discussion
  section is omitted when there are no applicable discussions, and is only
  supplied on the first turn — later turns rely on the resumed session and
  refreshed route state after sync or comment submission.
- Later turns include only the new message, newly selected tags, and currently
  open file; the resumed provider session retains the initial context.
- The user message is rejected when blank. Tags are validated strict objects:
  a diff-line tag carries `path`, `side`, inclusive `startLine`/`endLine`, and
  the hunk header; a markdown-block tag carries `kind: "markdown"`, `path`,
  the source-line range, and an optional `quote`; a file tag carries
  `kind: "file"` and `path` only. A description tag carries
  `kind: "description"`, an optional inclusive `startLine`/`endLine` pair, and
  a required `quote`. Unknown fields and kinds are rejected.
- Prompt files are stored under the review's `prompt/` directory. User and
  assistant entries are appended to that chat's `chats/<chatId>.ndjson`;
  each chat owns its provider session id, stored in state and on each
  transcript entry.

### Skills

Skills are managed in Settings and are available through the token-protected
`/api/skills*` endpoints.

| Method | Path | Body | 2xx | Errors |
|---|---|---|---|---|
| GET | `/api/skills` | — | 200 `{skills: SkillSummary[]}` | — |
| POST | `/api/skills` | `{name}` | 201 `{skill: SkillSummary}` | 400 D4 name-validation error; 409 conflict |
| GET | `/api/skills/<name>?version=N` | — | 200 `SkillDetail` | 400 `Invalid skill version` (must match `^[1-9]\d*$`); 404 |
| POST | `/api/skills/<name>` | `{text}` | 200 `{version}` | 400 `Skill text must be a string`; 404 |
| POST | `/api/skills/<name>/versions` | `{text}` | 200 `{version}` | 400 `Skill text must be a string`; 404 |
| POST | `/api/skills/<name>/active` | `{version}` | 200 `{activeVersion}` | 400 `Invalid skill version` (not a positive safe integer); 404 |
| DELETE | `/api/skills/<name>` | — | 200 `{deleted: true}` | 404 |

Invalid names return the D4 message in validation order: `Name is required`,
`Use only letters, numbers, _ and -`, `Name must be more than 3 characters`,
`Name must be 64 characters or fewer`, then `A skill with this name already
exists` for a case-insensitive duplicate.

Skill names are URL-decoded; a decode failure returns 400 `Invalid skill
name`. Non-object JSON bodies return 400 `Expected a JSON object`, and other
method/action combinations return 404. Store errors map to 400 (invalid), 409
(conflict), or 404 (not found); unexpected errors return 500. If no skill store
is injected, skill routes return 503 `Skills are unavailable`.

In Settings, the Skills tab shows each skill with its active version. Its
scrollable skill column keeps **New skill** pinned at the top. **New skill**
opens a cancellable dialog; the name field shows inline validation while typing
and Create remains disabled until valid. Names must use only letters, numbers,
`_`, and `-`, be 4–64 characters long, and be unique case-insensitively. The
exact validation messages are `Name is required`, `Use only letters, numbers,
_ and -`, `Name must be more than 3 characters`, `Name must be 64 characters
or fewer`, and `A skill with this name already exists`.

Typing `/` at the start of a chat message or after whitespace opens a popover
above the slash with up to three most-recently-used skills. Typing filters by
name prefix; ArrowUp/ArrowDown navigate and Enter selects. When no skills
match, **No matches** appears beside a plus button that opens Settings on the
Skills tab. The composer placeholder tells users to type `/` to open the
skills menu.

The client sends the raw chat draft unchanged. Before registering the turn,
the server expands recognized tokens to the corresponding active skill text;
unknown names stay literal. If the expanded message is blank, the server
returns `Chat message must not be empty`; no title is written and no transcript
entry is stored. Chat titles use the raw message.

Persisted user entries contain expanded text and `skills` references with each
skill's name, version, and exact text; entries without skill references use
`skills: []`. The transcript collapses referenced skill text back to its
`/<name>` token and renders it as a tag, including for optimistic entries.
Assistant entries are unchanged.

### Chat agent binding

Each new chat, including an Explain chat, binds its agent/model/effort from the
effective selection of the active `review-chat` prompt version at creation.
Every turn in that chat uses its persisted binding, even after Review settings
or prompt versions change. Older bound chats without effort keep effort unset
and continue without an effort flag. An unbound chat with no transcript and no
session binds from the `review-chat` slot at its first turn. An unbound chat
with a transcript or session (a legacy chat) binds to the current global
agent/model/effort at its next turn. Either binding is persisted, and the chat
switcher shows the binding for bound chats.

Tag line adds one line to agent-chat context. Shift-selecting two lines in the
same hunk creates an inclusive context range. Dragging from a line's Tag line
button to another line in the same hunk on the same side adds that inclusive
range as one tag in a single gesture; the drag is clamped to the origin hunk
and the origin side, Esc aborts the drag with no tag added, and releasing the
mouse outside the diff panel commits the last clamped range. Revealed
inter-hunk context lines have no hunk to clamp to, so they keep tagging one
line at a time via their own click and are never part of a drag. The diff
header's `Tag whole file` button adds one path-only `{ kind: "file", path }`
tag — no line range is implied. The button appears for any selected non-empty
path, binary files included; there is no binary policy, so binary, collapsed,
stat-only, and renamed files can all be tagged the same way. It is deduplicated
against existing tags and never creates a GitLab discussion. In Overview,
`Tag whole description` adds `{ kind: "description", quote }`; Tag on a
description block (by click, keyboard, or drag across blocks) adds
`{ kind: "description", startLine, endLine, quote }`. The agent composer labels
these `MR description (whole)` / `MR description:S-E`; description tags are
deduplicated against existing tags and never create a GitLab discussion.
Dragging
from a rendered-Markdown block's Tag button across later blocks adds one tag
spanning those blocks' source lines, snapping to block boundaries. Tags can
be removed before sending, or cleared all at once. The UI streams text and
tool start/end activity, keeps partial assistant text on failure/cancel, and
enables the next turn after Stop. At most one turn runs per chat; different
chats can run in parallel. Switching chats never interrupts a running turn,
and chats cannot be deleted. Enter in the composer submits the message,
Shift+Enter inserts a newline, and Ctrl/⌘+Enter does nothing.

**Explain** on a published discussion (`POST /api/comments/explain`) appends
one ordinary chat titled `Explain: <first non-system note excerpt>` (falling
back to `Explain: <path>:<line>`, then `Explain comment`), makes it active,
and the browser immediately starts its first turn through `POST /api/chat`
with no tags. That user message is the `review-explain-comment.md` prefix
prompt, then a `## Comment` block (resolved/unresolved status with the anchor
position, followed by every non-system note as `<author> (<createdAt>):` and
its verbatim body), then a `## Diff excerpt` block listing every diff line
within 10 lines of the anchored line on its side as `<old>\t<new>\t<+|-| ><text>`,
with the anchor row prefixed `> `. The expanded diff is preferred over the
compact one; an unpositioned or unmatched discussion gets the single line
`No diff excerpt available for this comment.`. The turn is a normal first turn
with the `review-chat` system prompt, so busy tracking, Stop, follow-ups, and
resume behave like any chat. Explain and New chat are disabled while either
creation request is in flight; a failed creation reports its error in the
active chat (or as the page error when no chat is active) and selects nothing.

**Reload limitation:** A page reload drops the browser-side stream readers. The
server turn keeps running, still appends the assistant entry, and
`GET /api/state` reports the chat as busy, but text streamed during the reload
is not replayed; it appears once the transcript is refetched.

## 7. Positioned comment lifecycle

A reviewer can add a comment from a line, an inclusive same-side selection, a
drag from a line's Comment button to another line in the same hunk on the
same side, or a tagged line. A comment drag is clamped to one hunk so it can
always build a valid GitLab position. Creating a comment immediately opens an
empty local draft editor below the selection's last line. The user writes its
body; no agent turn or comment-generation prompt runs. The draft is local until
its own Send: there is no batch submit. Draft statuses are `draft`, `sending`,
`posted`, and `failed`; Cancel removes that draft, Edit persists its body
changes, and failed drafts keep their error with Retry. While sending, the
draft is persisted before `GitHost.createDiscussion`; the UI shows `Sending…`,
disables Edit and Send for that draft, and keeps Cancel available. A post
failure transitions that draft to `failed` with its error.

Multiple drafts can remain open at once, including drafts on the same anchor.
Each card is identified by its draft ID: Edit, Send, Retry, Cancel, and
From chat act only on that ID. Sending or canceling one draft does not remove,
close, or change another draft's body, anchor, or controls.

Edits are persisted optimistically and serialized per draft ID. Send and Retry
wait for that draft's latest edit to persist before posting; a failed edit
prevents posting an older body and leaves that draft editable with its error.
Edits and sends for other draft IDs remain independent.

Generation targets only the clicked draft ID. It snapshots the selected chat
at click time, and its success, failure, or Stop affects only that draft.
Delayed generation or persistence results cannot replace newer state for a
draft or restore a canceled draft.

### From chat

Drafts can be generated from the chat currently selected in the agent pane.
The **From chat** action is available for positioned diff-line drafts and
rendered-Markdown block drafts when the selected chat has an assistant reply
with non-blank text and is not busy. It snapshots that transcript, anchor,
and any context tags at click time, then runs one fresh read-only agent session
with the active `review-comment-from-chat` prompt version. The session reads a
temporary conversation file containing the anchor and transcript and writes
only the generated Markdown body to its run directory. On success, an empty
draft is replaced; for a non-empty draft, generated text is appended below
existing text with one blank line.

The route rejects guards in this order:

| Condition | Status | Message |
|---|---:|---|
| body `chatId` invalid (`CHAT_ID_PATTERN`) | 400 | `Chat id is invalid` |
| no store | 503 | `Review store is unavailable` |
| draft missing | 404 | `Draft not found` |
| draft `posted` | 409 | `Posted comments cannot be edited` |
| draft `sending` | 409 | `Comment is sending` |
| generation already active for draft | 409 | `Comment is already generating` |
| chat unknown | 404 | `Unknown chat: <chatId>` |
| `activeTurns.has(chatId)` | 409 | `Wait for the chat reply to finish` |
| no assistant entry with non-blank text | 409 | `Selected chat has no replies yet` |
| agent unavailable (`agentForSlot("review-comment-from-chat", options.reviewAgent)` returns undefined) | 503 | `Review agent is unavailable` |

The temporary conversation file and every other artifact in the
`comment-from-chat-*` run directory are deleted after success, failure, stop,
or timeout. A 600-second timeout reports
`Comment generation timed out after 600 seconds`. Missing or blank output
reports `Agent returned no comment text`; agent errors are surfaced inline and
leave the draft body unchanged. Stop aborts the run without writing or showing
an error. Cancel deletes the draft and aborts its run.

The server listens for both request disconnect and SSE stream cancellation.
Either disconnect aborts the agent run, removes its run directory, and prevents
any draft write. A browser reload or tab close therefore leaves the draft body
unchanged.

Before Send, mole-tools validates the selection against the parsed diff and
current `diff_refs`:

- `side: "new"` anchors `new_line`; `side: "old"` anchors `old_line` (needed
  for deleted lines).
- `old_path` and `new_path` come from the parsed file.
- A multi-line range emits GitLab's `line_range` on one side only. Both endpoints
  must exist in the same diff hunk and the anchor is the range's end line.
- Cross-side ranges, reversed ranges, missing hunk lines, stale refs, and paths
  that do not match the selected side are rejected before the API call.

A successful Send posts exactly one discussion for that draft, refetches
discussions and review state, and retains that draft as `status: "posted"` with
`postedDiscussionId` while the refreshed discussion renders in the read-only
posted thread. Refresh does not close peer drafts: reconciliation keeps each
peer's newer local or pending per-ID state until its persistence completes.
Older GET, PUT, create, send, or generation results cannot replace newer
per-ID state or resurrect a canceled draft. Posted comments are not editable
in this UI. A post failure keeps the draft editable with its inline error;
Retry applies only to that failed draft.

## 8. Plan mode and markdown rendering

`--mode plan` uses the plan-oriented layer prompt and otherwise runs the same
repository, diff, chat, comments, persistence, and sync flow as `--mode code`.
Changing mode for an existing review invalidates its cached layers so the new
prompt runs; it does not create a second worktree or review store.

Files ending in `.md` or `.mdx` have a Rendered/Diff toggle. Added markdown
defaults to Rendered; modified markdown defaults to Diff. Rendered mode reads
file contents from the worktree, parses GitHub-flavoured Markdown, sanitizes the
HTML, and highlights fenced code. Fenced `mermaid` blocks render with the
bundled Mermaid runtime using strict security. If Mermaid or Markdown rendering
fails, the UI displays the error and source instead of a blank pane. Diff mode
always remains available.

## 9. Persistence and synchronization

All paths are rooted at the directory containing the configured config file
(`~/.config/mole-tools/` by default):

```text
repos/<host>/<projectPath>/                         cache clone
worktrees/<host>/<projectPath>/mr-<iid>/            detached worktree
reviews/<host>/<projectPath>/mr-<iid>/review.json   zod-validated state
reviews/<host>/<projectPath>/mr-<iid>/chats/<chatId>.ndjson per-chat transcript
reviews/<host>/<projectPath>/mr-<iid>/chat.ndjson      one-time adoption source
reviews/<host>/<projectPath>/mr-<iid>/layers/<run>.json
reviews/<host>/<projectPath>/mr-<iid>/flows/        flows, their diff and last run
```

`review.json` is written through a temp file followed by atomic rename and a
serialized write queue. Each `chats/<chatId>.ndjson` stores one JSON object per
user or assistant entry: `{ role, text, tags, at, sessionId }`. State includes
MR identity and nullable lifecycle state (`mr.state`), mode, revision/diff refs,
repo/worktree paths, layer status and guide, viewed files, `chats`,
`activeChatId`, and comment drafts. The legacy `chatSessionId` field is
read-only and retained only for reading pre-multi-chat v1 files. The legacy
`chat.ndjson` file is adopted once into the per-chat directory. State and
transcript are validated when read. A state version mismatch discards the old
v1 file and starts fresh; there is no schema migration.

The read-only freshness check is not itself a sync:

1. On explicit **Refresh**, the UI calls `GET /api/refresh` to fetch current MR
   metadata/head and compare the head SHA with persisted `revision.headSha`. It
   reports head drift and the number of new commits when locally comparable;
   it does not mutate review state or the worktree.
2. After every successful freshness check, whether the head is unchanged or
   stale, the UI calls `POST /api/sync` and replaces its current API state with
   the returned complete state before regenerating layers; the header uses
   lifecycle metadata from that returned state. The header exposes one
   **Refresh** control and a freshness badge when stale; there is no
   separate Sync control or polling/background sync.
3. Setup and every sync fetch current MR metadata, including lifecycle state.
   A missing lifecycle value is persisted as `null`, including for legacy
   review files without `mr.state`; it is not inferred from approval or
   mergeability. If head SHA and all fetched diff refs exist and match persisted
   refs, sync updates metadata only—including lifecycle state—without rebuilding
   the worktree/diffs or changing revision `syncedAt` or layer state. This also
   applies when only lifecycle metadata changed at the same revision. If head
   SHA or refs differ, or refs are unavailable, full code sync recomputes merge
   base, worktree, diffs, refs, and revision, and marks existing layers stale.
   It also stops a running build of flows, and keeps the importance scores of the
   old revision for saved flows of that revision.
   Both paths return current MR metadata and discussions; discussions replace
   the in-memory list wholesale and are not persisted.
4. When a discussion provider exists, sync fetches discussions before changing
   persisted state, worktree, or cached discussions. A discussion preflight
   failure returns a non-2xx error and retains prior persisted/local review
   data, worktree, and discussions. A failed freshness check or sync stops
   refresh before layer regeneration and appears through the UI's existing
   error toast; retry with a recovered provider can apply the updates.
5. Sync retains local chats/transcripts, viewed-file progress, and drafts.
   Full code sync flags drafts whose anchors no longer resolve with
   `staleSince`; drafts are not auto-posted. Metadata-only sync leaves revision,
   worktree, diffs, layers, and anchors unchanged. After successful sync,
   Refresh regenerates layers for either metadata-only or full code sync.

## 10. Failure and non-goals

Once the server is up, agent, host discussion, file, sync, and layer failures
are returned as UI-visible errors with retry where applicable. A failed layer
does not hide the diff or chat; a failed discussion post preserves its draft;
a stale anchor is rejected before posting. API responses are `no-store`.

Update-check failures—including offline access, non-2xx responses such as rate
limits, invalid JSON or tags, and timeout—degrade to no Update button. They do
not produce a CLI or UI error.

This feature does not provide remote access, a background daemon, automatic
worktree cleanup, batch review submission, discussion editing/resolution after
posting, merges, or hosts other than GitLab and GitHub.
