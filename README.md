# mole-tools

Interactive review of a GitLab merge request or a GitHub pull request, in a local web UI on your computer.

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/danieloxer14/mole-tools/main/install.sh | bash
```

Installs the `mole-tools` binary to `/usr/local/bin` (macOS arm64 only).

Run the same command again to update an existing installation.

## Use

```bash
mole-tools review <mr-or-pr-url>     # see "Review" below for the options
mole-tools --help                    # the commands
mole-tools review --help             # the options of review
mole-tools --version
```

Before the first review, set up a host CLI and an agent: see [Review-agent setup](#review-agent-setup).

---

## Configuration

A `review` without a config file writes a default one to `~/.config/mole-tools/config.json`, and goes on.

### Configuration Reference

Location: `~/.config/mole-tools/config.json`
JSONC (JSON with `//` comments) is supported natively.

#### Review — Agent and Model Selection

`review.model` is passed to the selected review agent (`omp --model <name>`, `claude --model <name>`, or `codex exec -m <name>`). Omit `review` to use the default Claude agent and binary; Claude reviews then pass `--model opus`, which Claude CLI resolves to its latest Opus alias. Effort remains at the CLI default unless configured.

```jsonc
// OMP: choose a model visible to the selected OMP executable.
{
  "review": {
    "agent": "omp",
    "model": "openai/gpt-5.2",
    "effort": "high",
    "layerTimeoutSeconds": 600,
    "largeFileLineThreshold": 800
  }
}
```

```jsonc
// Claude Code: model and effort are optional.
{
  "review": {
    "agent": "claude",
    "binary": "claude",
    "model": "sonnet",
    "effort": "high",
    "layerTimeoutSeconds": 600,
    "largeFileLineThreshold": 800,
    "maxLayerPromptBytes": 100000
  }
}
```

`review.binary` replaces only the executable name or path. When omitted, the
selected agent's executable name is used. A configured model is sent unchanged
as `--model <name>` for OMP and Claude, or `codex exec -m <name>` for Codex.
When Claude's model is omitted, reviews pass `--model opus`, the latest Opus
CLI alias. OMP effort is sent as `--thinking <level>`, Claude effort as
`--effort <level>`, and Codex effort as `-c model_reasoning_effort=<level>`.
Unset effort sends no effort option; Codex's `-c` option is not an OMP effort
flag.

The **Prompts** tab manages the seven standard review prompts (`review-layers-code`,
`review-layers-plan`, `review-chat`, `review-explain-comment`,
`review-comment-from-chat`, `review-importance`, and `review-file-summary`); when **Settings > Features > One pager** is on, it also shows `review-one-pager` and `review-one-pager-chat`. Each prompt version has Agent, Model, and Effort settings, except `review-file-summary`, which runs as part of `review-importance`.

The OMP model dropdown comes from `models --json` run by the selected OMP
executable. Effort choices are limited to values advertised as supported for
that model. Claude model discovery uses the Anthropic Models API when the
server has `ANTHROPIC_API_KEY`; API visibility reflects that key's entitlement,
not entitlement for the separate Claude CLI account. Without that key, the
dropdown offers the Claude CLI aliases `sonnet`, `opus`, and `haiku`; these
aliases are not a complete CLI catalog. API visibility does not prove CLI
account entitlement. Existing custom model selections remain selectable until
changed. Catalog failures remain visible and retryable. Codex model discovery
uses the selected Codex CLI's `codex debug models` catalog; any model name can
also be entered, or left blank to use Codex's configured default.

Effort is optional. OMP accepts `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, and `auto`; model discovery narrows the dropdown to supported values. Claude accepts `low`, `medium`, `high`, `xhigh`, and `max`. Codex accepts model-specific reasoning levels. Unset effort sends no effort option.

Each prompt field overrides its corresponding General default independently when Agent is **Default**. An explicit prompt agent uses only that version's model and effort; blank values send no corresponding option except Claude's model, which defaults to `--model opus` (the latest Opus CLI alias). Explicit model values are forwarded unchanged, without borrowing another agent's global defaults. New chats, including Explain chats, persist the effective agent/model/effort at creation; later settings or prompt edits do not rebind them. Older prompt versions and bound chats without effort remain unset and continue without an effort option. An unbound legacy chat with existing transcript binds current global defaults at its next turn.

Review chat turns use read-only inspection tools (`read`, `grep`, `glob`, `bash`) for OMP and Claude; Bash is limited by prompt policy to read-only commands. Codex review chats run in its `read-only` sandbox, with the review working directory marked `untrusted` to prevent project-local Codex configuration from granting reviewed code access to local MCP commands or broader workspace/network permissions. In all Codex turns, commands run inside the sandbox without approval, and requests to leave the sandbox are refused. Codex layer and comment-from-chat turns run in `workspace-write` with the review output directory added via `--add-dir`; the review worktree is writable to Codex in those turns, so prompt policy is the guard, as for OMP's `bash` tool. This write access is an intentional exception to the read-only review boundary, limited to those turns.
One-pager generation persists Markdown returned by the agent through the host app: Claude and Codex write only within the temporary run directory, while OMP returns Markdown without file-write tools. For one-pager chat, Claude receives Read/Grep/Glob and Write/Edit scoped to the document directory; Codex uses a read-only profile with writes scoped to the document directory; OMP receives read/grep/glob without write tools and stays read-only. Codex one-pager generation and chat scoped-write turns deliberately use `--ignore-user-config --strict-config`: user `config.toml` settings, including provider and default model, are not loaded. The one-pager prompt version can select Codex agent/model/effort, but cannot configure provider. If you rely on a non-default Codex provider or other user-config settings, ensure scoped turns can run without user config.

Generation sends bounded MR metadata and parsed diff hunks (64 KiB input, 64 KiB message, 96 KiB combined prompt). If diff/file content is omitted, the host writes a complete parsed-diff JSON Lines sidecar under the disposable run directory without injecting its contents into the initial message. The agent receives a separate read-only evidence-directory grant and reads the sidecar in chunks; truncated MR-description text remains unavailable and must not be inferred.

Prompt versions can select an agent and model independently. A version whose agent is **Default** inherits the global Review agent/model above; a version with an explicit agent uses that agent and its version model, or Claude's latest Opus CLI alias (`--model opus`) when Claude's model is blank. Explicit Claude models are forwarded unchanged. Chats keep the agent/model they were bound to when created, even after the global setting or prompt version changes. For a non-default agent kind, mole-tools uses the `omp`, `claude`, or `codex` binary from `PATH`; `review.binary` applies only when the selected agent is the configured default.


#### Optional Sections

```jsonc
{
  "jira": {
    "enabled": true,
    "branchPattern": "[A-Z]+-[0-9]+",
    "url": "https://your-domain.atlassian.net",    // required when enabled
    "email": "you@example.com",                     // for Jira Cloud (Basic auth)
    "apiKey": "your-api-token"                      // API token
  },
  "diff": {
    "ignore": ["*.lock", "pnpm-lock.yaml", "bun.lockb", "package-lock.json", "*.snap"]
  },
  "review": {
    "agent": "claude",                       // "omp", "claude", or "codex"; default "claude"
    "binary": "claude",                     // optional binary override
    "model": "review-model",                // optional model for the selected agent
    "layerTimeoutSeconds": 600,
    "largeFileLineThreshold": 800,
    "maxLayerPromptBytes": 100000
  }
}
```

| Field | Purpose |
|---|---|
| `jira.enabled` + creds | Layers read the Jira issue when a ticket key (e.g. `PROJ-123`) is in the source branch name or the title. |
| `jira.branchPattern` | Regex to extract ticket keys. Default: `[A-Z]+-[0-9]+` |
| `diff.ignore` | File globs whose changes the agent does not get. The review lists the files and shows their diff on request. |
| `review.agent` | Selects the review adapter (`omp`, `claude`, or `codex`); defaults to `claude`. |
| `review.binary` | Optional executable name/path. Defaults to selected agent name. |
| `review.model` | Optional model name for the selected review agent, forwarded as `omp --model <name>`, `claude --model <name>`, or `codex exec -m <name>`. |
| `review.effort` | Optional agent-specific effort; forwarded as OMP `--thinking`, Claude `--effort`, or Codex `-c model_reasoning_effort=<level>`. Unset keeps CLI default. |
| `review.layerTimeoutSeconds` | Maximum seconds for one layer-guide run; default `600`. |
| `review.largeFileLineThreshold` | Diff-line count above which a file starts collapsed; default `800`. |
| `review.maxLayerPromptBytes` | Maximum UTF-8 bytes sent to one layer-guide run; default `100000`. |

### Prompts — Presets and Versions

Prompt presets and their version history live beside `config.json`:

```text
~/.config/mole-tools/
├── config.json
└── prompts/
    └── <slot>/
        └── <preset>/
            └── NNN.md
```

The prompt slots are `review-layers-code`, `review-layers-plan`, `review-chat`,
`review-explain-comment`, `review-comment-from-chat`, `review-importance`,
`review-file-summary`, `review-one-pager`, `review-one-pager-chat`, and `review-flows`. The one-pager slots appear in
**Settings > Prompts** only when **Settings > Features > One pager** is on, and `review-flows` only when **Flows** is on.
Each slot can have multiple presets. The active text is the highest-numbered
version of the active preset. The shipped default seeds `default/001.md` on
first access and refreshes text-only v1 files while they remain the only
version. Saving through the UI creates a new version, so saved edits remain
intact. Metadata-bearing prompts and migrated legacy flat prompt files are
preserved. `config.prompts` records the active preset per slot (a missing entry
means `default`).

The seven standard review prompt slots are managed from **Settings > Prompts**;
the one-pager prompt slots appear there only when **One pager** is on, and the
Flows prompt only when **Flows** is on.
General review defaults are in **General**. Saving a prompt creates a new
version, **Roll back** copies an older version forward as a new latest version,
and **Reset** writes the shipped default as a new version. This history is
append-only: mole-tools never deletes prompt versions.

Updated shipped defaults replace eligible `default/001.md` files when v1 is
the preset's only version. Hand-edited plain-text v1 files cannot be
distinguished from old shipped defaults and will be replaced; save edits in
**Settings > Prompts** to preserve them as a new version. To adopt updated
layer guidance after customizing a prompt, use **Reset** for
`review-layers-code` and `review-layers-plan`; Reset saves the shipped guidance
as a new version while preserving existing history. Use **Regenerate** to
apply updated layer prompts to cached layers.


Existing flat prompt files migrate lazily, once on first access of their slot:
`prompts/<slot>.md` becomes `<slot>/default/001.md`. Do not move these files
manually; the first read preserves their text in the new layout.

Activating a preset, changing review-agent settings, changing the color theme,
or floating, docking, collapsing, or opening the agent panel persists the choice
with `updateConfig`. That helper rewrites
`config.json` and does not preserve comments, so keep important notes outside
the generated config. It keeps all settings, also those that mole-tools does not
know.

User-authored review skills are stored separately under
`~/.config/mole-tools/skills/<name>/`:

```text
~/.config/mole-tools/
└── skills/<name>/
    ├── skill.json
    └── NNN.md
```

`skill.json` records the active version and most recent use; each `NNN.md`
file contains one version of the skill text.

Each review prompt version may begin with YAML-style frontmatter containing
optional agent/model/effort metadata:

```text
---
agent: omp
model: openai/gpt-5.2
effort: high
---
Review the changed code for correctness and risk.
```

With Agent **Default** or unset, each blank field inherits its matching global
Review default. For an explicitly selected Claude agent, blank Model uses
`--model opus` (the latest Opus CLI alias) and blank Effort uses the Claude
CLI default. Other explicitly selected agents use their CLI defaults for blank
Model or Effort. Older versions without effort keep it unset. Review
effort uses OMP `--thinking`, Claude `--effort`, or Codex `-c model_reasoning_effort=<level>` (available Codex levels vary by model); unset means no effort flag.

| Slot | Used by | Customise for |
|---|---|---|
| `review-layers-code` | `review` default `--mode code` | Ordered end-to-end runtime boundaries and test coverage for code review. |
| `review-layers-plan` | `review` default `--mode plan` | Architecture decisions, deliverable completeness, and acceptance-criteria testability for plan review. |
| `review-chat` | Review UI chat | Chat-review behavior and response format. |
| `review-explain-comment` | Review UI **Explain** on a review discussion | A 1–2 sentence non-technical manager TL;DR for a review comment. |
| `review-comment-from-chat` | "Comment from chat" | One concise reviewer-voice comment distilled from chat. |
| `review-file-summary` | Review importance run | The title, Why, Before and after, and Not obvious above each file's diff. |
| `review-one-pager` | One pager generation (Features > One pager) | Writes a reviewer-facing one-page Markdown summary of the MR. |
| `review-one-pager-chat` | One pager chat (Features > One pager) | Answers questions about the summary; Claude and Codex can edit it in place, while OMP remains read-only. |
| `review-flows` | Flows (Features > Flows) | What makes a good step, flow and text. The app adds its fixed output rules after it. |

Review layers are cached per MR. After changing either layer prompt, use
**Regenerate** in the review UI to apply it to existing cached layers. A chat
prompt edit applies to the next newly started chat turn. The review runtime
still enforces read-only tool allowlists and output schemas; prompt text cannot
relax those constraints.

#### Upgrading

mole-tools is a review tool only. The other commands and their settings are gone:
`providers`, `models`, `dynamicEnvRepos`, `dynamicEnvScript`, `autoReviewer`,
`worktreePrune`, `reviewBabysitter`, and the prompts of `commit` and
`merge-request`. An old config file still works: mole-tools ignores these
settings and does not remove them. Saved prompt files stay on disk. Legacy flat
prompt files migrate automatically on first access as described above.

---

## Review

### `review` — Interactive GitLab Merge-Request and GitHub Pull-Request Review

Opens a local review surface with a full-width merge-request header above its
three review columns. The left sidebar offers **Layers** and **Files** tabs:
Layers tracks generated review layers and coverage, while Files provides
changed-file navigation. The centre column is reserved for the selected diff;
it does not contain a second files browser. The right column provides persistent,
read-only agent chat. Two buttons in the chat header float it over the review or
collapse it; an Agent button in the header then shows the progress of all chats
and opens it again. Overview opens first with the merge-request description;
use the header to switch to Code for layers, files, and diffs, or back to
Overview. Comments stay local drafts until you explicitly send each one as a
positioned GitLab discussion or GitHub review comment. Each published
discussion or review comment has an **Explain** button that opens a new chat
pre-loaded with the surrounding diff: the chat is titled `Explain: …` after
the comment, and its first turn uses the active `review-explain-comment` prompt preset, the comment's notes,
and a diff excerpt around the anchored line (marked `>`) — or
`No diff excerpt available for this comment.` for a general discussion — so
the agent replies with a plain-language explanation you can follow up on.

Positioned comments support both single-line and multiline selections. If a
failed draft follows sending, the host may already have created the comment
before its response could be processed. Check the host for an existing comment
before using **Retry** to avoid posting a duplicate.

Review layers have one completion circle on the right of the title, sized like
the chevron: Open is neutral, Done is green with a check, and hovering or
focusing the circle previews the action (check to complete, cross to reopen).
Stale layers retain a warning badge. Layer descriptions render as compact,
sanitized GitHub-flavoured Markdown with preserved line breaks; unsafe HTML is
removed and unsafe link targets are neutralized.

Drafts support local Write/Preview Markdown modes. Published positioned and
general discussions render sanitized GitHub-flavoured Markdown; collapsed
discussion summaries remain plain text.
Rendered Markdown file previews retain horizontal gutters for block actions and wide content such as Mermaid diagrams.

The **Settings** dialog has five tabs: **General**, **Prompts**, **Skills**,
**Appearance**, and **Features**; it opens on **Prompts**. **General** contains
**Default Agent**, **Default model**, **Default effort**, and **Show whitespace
changes**. That toggle applies immediately to the current review, not review
defaults. The **Prompts** tab manages the seven standard review prompt slots
(`review-layers-code`, `review-layers-plan`, `review-chat`,
`review-explain-comment`, `review-comment-from-chat`, `review-importance`,
`review-file-summary`),
plus `review-one-pager` and `review-one-pager-chat` only while **One pager**
is on and `review-flows` only while **Flows** is on, and their preset versions, each with Agent, Model, and Effort dropdowns.
OMP models come from the selected executable's `models --json` catalog; Claude
uses the Anthropic Models API with a server `ANTHROPIC_API_KEY`, or CLI aliases
only without it. API-key entitlement does not establish Claude CLI access, and
aliases are not a full CLI catalog. Optional effort choices are model-compatible;
OMP sends `--thinking`, Claude sends `--effort`, and Codex sends its model
reasoning effort setting.

With Agent **Default**, each unset prompt field inherits its matching General
value. An inherited effort unsupported by an explicitly selected prompt model
is omitted for that run, leaving the model's agent default in effect; prompt
metadata remains unchanged. Changing Default Agent is rejected when an active
default-agent prompt has a saved effort unsupported by the new agent; change or
clear that effort, or assign that prompt an explicit agent first. An explicit
Claude prompt agent with blank Model uses `--model opus` (the latest Opus CLI
alias), while blank Effort uses the Claude CLI default. Other explicit prompt
agents use their CLI defaults for blank Model or Effort. New chats,
including Explain chats, bind agent/model/effort once; existing bindings do not
change when settings change. Legacy prompt versions and chats without effort
keep it unset.

The **General** tab shows the installed version as small grey text at the bottom-left. Each `mole-tools review` launch silently checks GitHub's public `releases.json` catalog in the background; the browser reads the result from token-protected `GET /api/version`. When a newer version is available, the review header shows **Update X.Y.Z available**, and its release notes open automatically once per version. Close the dialog and select the header button to reopen it manually. A failed catalog fetch is silent: no update button or release notes appear.

### Skills

The **Skills** tab lists each skill and its active version in a scrollable
column; **New skill** stays pinned at the top while that list scrolls.
**New skill** opens a cancellable name dialog. The dialog shows `Name is
required`, `Use only letters, numbers, _ and -`, `Name must be more than 3
characters`, `Name must be 64 characters or fewer`, or `A skill with this name
already exists` inline as applicable. **Create** stays disabled until the name
is valid. Skills cannot be renamed. Choose a version from the version dropdown.
**Activate** makes a selected inactive version active; **New version** copies
the editor text into the next version and activates it. **Save** overwrites the
active version, while inactive versions are read-only. **Delete** asks for
confirmation and removes the skill and all its versions.

In chat, type `/` at the start of the message or after whitespace to open a
popover above the slash with up to three most-recently-used skills; continue
typing to filter by name prefix, use the arrow keys to move, and press Enter to
select. The composer placeholder also explains how to open this menu. When no
skills match, **No matches** appears with a plus button that opens Settings
directly to the Skills tab. A selected skill appears as a highlighted
`/<name>` tag, and Backspace or Delete removes the whole tag. When sent, the
server replaces tags with their skills' active text; the transcript shows the
tags instead of that text.

The **Appearance** tab has a **Color theme** dropdown: **Default** (dark) or
**Light** (light-grey background, dark-grey text, orange accents slightly
lighter than in Default). The
choice applies immediately and is saved as `appearance.colorTheme`
(`"default"` or `"light"`) in `config.json`.

#### Features

The **Features** tab manages the review feature flags: **One pager**, **Flows**,
**Grouped flows** and **Analytics**. All are off until you turn them on. **Grouped flows** needs
**Flows**: while Flows is off, its switch is disabled and keeps its value. The values are stored in `~/.config/mole-tools/features.json` as a JSON object
keyed by flag ID, for example `{ "one-pager": false }`. Missing files or keys
default to off; invalid files also use defaults and are not rewritten until a
toggle. Unknown keys are preserved when a flag is changed. Review importance
scoring is available in every review and is not a feature flag.

#### One pager

The `one-pager` flag enables **MR Description** and **One pager** tabs in
Overview. **Create** generates an agent-written, reviewer-facing Markdown
summary of the merge request; **Regenerate** replaces it with a newly generated
summary. The summary is saved at
`~/.config/mole-tools/reviews/<host>/<project>/mr-<iid>/one-pager/document/one-pager.md`.
Generation persists the Markdown response through the host app; it does not
depend on the agent creating the output file. Claude and Codex writes stay
within the disposable run directory; when evidence exists, their write scope is
limited to a sibling output subdirectory. If bounded input omits diff/file
content, the host writes complete parsed-diff JSON Lines to
`runs/<run-id>/evidence/complete-diff.ndjson`; the agent receives read-only
access to that evidence directory and must inspect it in chunks. The prompt
carries only the sidecar path and instructions, not its contents; the sidecar
is removed with the run directory.

The separate **One pager chat** uses its own prompt and model to answer
follow-up questions. Claude and Codex can edit the summary in place; OMP remains
read-only because its tools do not enforce directory-scoped writes. After
supported-provider edits, the rendered document reloads after a 500 ms debounce.

Review importance scores changed spans from 1–5 with a concise reason and
highlights their significance in the review. It is always available; its
`review-importance` prompt is managed with the standard prompts.

The same run writes a short title of the change in each file. It appears above
the file's diff and stays visible while you scroll. Select it to show why the file
changed, what is different now, and what is easy to miss. The open or closed choice
applies to every file until the page reloads. Edit the instructions in
**Settings > Prompts > File summaries**. A review scored before this feature
shows no titles until the next scoring run.


When scoring is ready, one shared importance review progress bar appears directly
beneath the Layers/Files tabs. Base weights for levels 1–5 are 1, 2, 3, 5, and
8 points (19 total). Each absent level donates its weight to the nearest
represented higher level; if no higher level is represented, the nearest
represented lower level receives it. Viewed scored changed lines earn their
represented level's full allocated share proportionally; context and unscored
lines don't count. Viewing all scored lines in any nonempty scored diff reaches
19/19. The target stays fixed at 13/19 (68% rounded), independent of which
levels are present. The tooltip states the target percentage and explains that
more important files fill the bar faster. Fill and accessibility value use the
19-point scale and saturate at 100%. A marker shows the target. Fill colour
blends through importance colours toward level 5 as progress approaches the
target and stays level 5 once reached; a subtle flame animates at that point,
but stays static with reduced motion.


```bash
mole-tools review https://gitlab.com/acme/api/-/merge_requests/42
mole-tools review https://gitlab.com/acme/api/-/merge_requests/42 --mode plan
mole-tools review https://gitlab.com/acme/api/-/merge_requests/42 --no-open
mole-tools review https://gitlab.com/acme/api/-/merge_requests/42 --refresh
```

| Option | Description |
|---|---|
| `--mode code\|plan` | Review lens; defaults to `code`. Plan mode changes the layer prompt only. |
| `--no-open` | Print the local URL without opening a browser. |
| `--refresh` | Re-fetch the MR head and rebuild the detached review worktree before serving. |

#### Flows

The `flows` flag adds a third main view, **Flows**, beside Overview and Code. A
flow follows what a user of the product does through the changed code, such as
"Hide a note". You read it one small step at a time, and do the full review there:
comments, tags, importance and viewed marks are the same as in Code.

1. Turn on **Settings > Features > Flows**, and open **Flows** in the header.
2. Press **Create flows**. The page says before how many agent calls it expects.
   The build runs in the background, and the first flow shows before the last one
   is ready. **Stop** ends it.
3. Follow the stops with **Next** (J) and **Previous** (K), or mark and go on with
   **Viewed, next** (N). Open a linked step from a card or from a marked name in
   the code. Rest on one to see a preview. **Back** (B) returns. **Graph** (G)
   shows the flow as a picture.
4. **Other important changes** has the important steps that no flow has. The row
   of tabs also says what has no flow, and why.

- The links between steps come from the TypeScript compiler in the app. They need
  TypeScript or JavaScript. Other languages have steps, flows and texts, but no
  cards. You install nothing, and the packages of the repo are not needed.
- After new commits, the view says **Out of date**, and the old flows stay.
  **Rebuild** makes new ones. Steps with unchanged code keep their viewed mark.
- A build uses many agent calls and tokens: about 50 calls for 2,400 changed
  lines. Flows and texts are written by AI and can be wrong. They help you to read
  the diff, and do not replace it.
- A large PR has at most 12 flows, and a smaller one 8. A file with more than
  1,000 changed lines gets one step without AI.
- The prompt, its agent and its model are in **Settings > Prompts > Flows**. The
  result is in `~/.config/mole-tools/reviews/<host>/<project>/mr-<iid>/flows/`.

With the flag off, there is no Flows view and no Flows prompt, and nothing of it runs.

**Grouped flows.** Flows often pass through the same steps. With the
`grouped-flows` flag on, flows that share at least half of their steps are one
group, and you review each shared step once.

- The top row has a menu with all groups and flows, the path of the open group,
  and the progress. In the path, branches part and meet, and each step is there
  once. **Graph** (G) shows the same path large, with every description.
- An open step says what each flow does there. Press the name of a flow, or
  choose it in the menu, to follow only that flow.
- The bottom of the menu says what no flow has, and why.
- The groups come from the saved flows, so no agent runs. During a build, each
  flow is alone, and the groups come when the build ends.
- You can turn it on or off during a review. The open step, the viewed marks and
  the comments stay.

#### Analytics

The `analytics` flag records what you do in a review, to compare **Flows** and
**Grouped flows** with **Layers** and **Files**. It also shows how often you opened
code again that you had seen. The chart button in the header, left of the link to GitHub
or GitLab, opens a dashboard over all reviews of this computer. It has filters for
time and pull request.

After you approve in the app, one question asks how well you understood the pull
request, from 1 to 5. You can close it.

You choose the mode of each pull request, so the dashboard shows how the groups
differ, and never says that a mode is better.

- **What is recorded:** which pull request, file and step you opened, how long you
  looked at it, what you marked as viewed, approvals, runs of the agent, and how
  many chats and comments you made. Time counts only while the page is in front
  and you were active in the last two minutes.
- **What is not recorded:** code, the text of messages and comments, names of
  chats, and names of people. The names of pull requests, layers and files are in
  the file.
- **Where:** `~/.config/mole-tools/analytics/analytics.db`, a SQLite file that
  only your user can read. Nothing is sent to another computer.
- **Copy or delete it:** use the menu at the top right of the dashboard. A copy can
  have numbers in place of the names of pull requests, files and layers.

While the flag is off, mole-tools makes no file and records nothing. When the file
cannot be written, the review goes on without analytics.

#### Review-agent setup

All review agents need access to the GitLab merge request or GitHub pull request,
a local Git checkout (or permission to clone the project), and one agent binary.
Authenticate GitLab with `glab` or GitHub with `gh` before starting a review:

```bash
brew install glab
glab auth login
glab auth status
brew install gh
gh auth login
gh auth status
```

Example GitHub pull request URL:

```bash
mole-tools review https://github.com/<owner>/<repo>/pull/<n>
```

Trailing paths such as `/files` are accepted. GitHub Enterprise hosts are
supported for review when authenticated with `gh` for that host.

`glab` or `gh` must be authenticated for the review URL's host. The host CLI
fetches request metadata and discussions, and sends comments or approval changes
made in the UI.

**OMP**

```bash
omp --version
omp models                         # list model names available to OMP
omp models find gpt                # optional: search available names
```

Configure OMP provider credentials through OMP before running a review.
Settings **General** discovers models from the selected OMP executable using
`models --json`; each model's advertised compatible effort choices appear in
the dropdown. The global and per-prompt selections apply to both layer
generation and chat according to the precedence above. Unset Effort retains
the selected agent's CLI default. An omitted Model retains OMP or Codex CLI
defaults; Claude instead receives `--model opus`, its latest Opus CLI alias.

**Claude Code**

```bash
claude --version
claude auth login
claude auth status
```

Claude is the default review agent. When no Claude model is configured, reviews
pass `--model opus`; Claude CLI resolves `opus` to its latest Opus alias.
Explicit `review.model` values are forwarded unchanged. Settings can show model
IDs visible to `ANTHROPIC_API_KEY` through the Anthropic Models API, but API
catalog visibility does not prove entitlement for the separate Claude CLI
account. Without the key, Settings shows only the `sonnet`, `opus`, and `haiku`
CLI aliases, not a complete Claude CLI model list. Claude effort uses
`--effort`; leave effort unset to use the CLI default.

**Codex CLI**

```bash
codex --version
codex login
codex login status
```

Set `review.model` to a model accepted by `codex exec -m`; omit it to use Codex's configured default.

**Local URL and token.** The CLI binds the server to `127.0.0.1` on an
ephemeral port and prints a URL like
`http://127.0.0.1:<port>/?t=<random-token>`. Token is minted per run and is
not persisted. Every `/api/*` request must send it as `?t=<token>` or the
`X-Mole-Token` header; requests without it receive `401`. Server exists only
while CLI runs. Press Enter in terminal to stop server. `--no-open` only
suppresses browser launch; it does not change server or token behavior.

**Safe worktree lifecycle.** Review prefers current directory when its
`origin` matches MR. Otherwise it reuses or creates a cache clone under
`~/.config/mole-tools/repos/`, then creates detached worktree under
`~/.config/mole-tools/worktrees/<host>/<project>/mr-<iid>/` at MR head. Layer
output lives outside the worktree. OMP and Claude chat use read-only inspection
tools; Codex chat uses a `read-only` sandbox. Codex layer and comment-from-chat
turns run in `workspace-write`, so the review worktree is also writable; prompt
policy is the guard against editing code under review. The worktree persists
for restart and is not auto-removed when the CLI exits; clean deliberately with
`git worktree remove` after checking path and any local work.

**Configuration.** `review.agent` selects `claude` (default), `omp`, or `codex`; `review.binary` selects a non-default executable, `review.model` selects the model, and optional `review.effort` selects agent-specific effort. General and per-prompt controls, catalog sources, and Claude entitlement limits are described in [the interactive review spec](specs/review/interactive-review.md) and [ADR 0005](docs/adr/0005-review-agent-port.md). Layer output and chat state persist per MR below `~/.config/mole-tools/reviews/`. Requires authenticated `glab` (GitLab) or `gh` (GitHub) for the review URL's host, plus the selected agent binary on `PATH`.

#### GitHub limitations

- GitHub description images are not proxied; private images may not render.
- Threads show at most 100 comments each.
- Unapprove dismisses your approving review and may require repository
  permission. Errors are shown.
- LEFT-side comments on renamed files may be rejected by GitHub; the draft is
  marked failed.

## Development

### Prerequisites

- [Bun](https://bun.sh) runtime
- A clean working directory clone of the repo

### Building

```bash
bun install                          # install dependencies
bun run build                        # compile to standalone binary (macOS arm64), and check it
./mole-tools --version               # verify binary works
```
# UI styles: Tailwind v4 + shadcn (base-luma). Production build runs scripts/build.ts because the CLI compiler skips bundler plugins.

Produces `mole-tools` — a standalone compiled binary with no external `node_modules` requirement at runtime.

### Running from Source

```bash
bun run dev review <url>              # any arguments of mole-tools
```

Runs the CLI directly against TypeScript sources without building.

### Testing

```bash
bun test                             # run all tests with coverage enabled by bunfig.toml
```

`bunfig.toml` enables coverage reporting but enforces no threshold; review the per-file table for gaps.

Tests live alongside source under `src/` (`*.test.ts`) and in a top-level `test/` directory for integration scenarios.

### Linting

```bash
bun run lint                         # biome check (formatting + linting)
```

### Releasing

Releases use a version-bump PR first. Do not tag or publish before that PR is merged and the user confirms the merge.

See `.claude/skills/release/SKILL.md` for the full release checklist.

Start from a clean, up-to-date `main`. Review the latest GitHub release and tag, inspect changes since that release, and validate root `releases.json`: it must be a non-empty newest-first JSON array with unique, strictly descending `MAJOR.MINOR.PATCH` versions. Each entry has exactly `version`, `description`, `features`, `improvements`, and `fixes`; description and listed strings are non-empty plain text, while category arrays may be empty. Require the first catalog version, current `package.json` version, latest GitHub Release, and latest tag to agree before choosing a patch, minor, or major bump.

Create a `release/vX.Y.Z` branch from `origin/main`. The dedicated version PR must change exactly `package.json` and `releases.json`: bump the package version and prepend a factual entry for that same version, preserving catalog schema and order. Commit and push both files, then open a PR to `main`:

```bash
git fetch --tags origin refs/heads/main:refs/remotes/origin/main
git status --short --branch
git branch --show-current
git rev-parse HEAD
git rev-parse refs/remotes/origin/main
gh auth status
gh release list --limit 1
git describe --tags --abbrev=0 origin/main
git switch -c release/vX.Y.Z origin/main
# Update package.json version and prepend matching releases.json entry.
git add package.json releases.json
git commit -m "chore(release): vX.Y.Z"
git push -u origin release/vX.Y.Z
gh pr create --base main --head release/vX.Y.Z --title "chore(release): vX.Y.Z" --body "Bump package version and add release catalog entry for vX.Y.Z."
```

Validate the catalog schema/order and package/latest-release version agreement, and review the diff/status to confirm exactly those two files changed. Stop after opening the PR. Wait for the user to review, approve, and merge it; do not approve or merge it or publish while approval is pending.

After the user confirms the merge, verify the PR is merged, switch to `main`, fetch again, and verify it is clean and matches `origin/main`. Confirm `package.json` and the first catalog entry match the approved version. The merged catalog entry is the sole source for GitHub Release notes: put its description first, then its non-empty **Features**, **Improvements**, and **Bug fixes** (`fixes`) in that order, preserving text verbatim and omitting empty categories. Do not separately curate or add notes. Save these derived notes outside the repository:

```bash
notes_file="$(mktemp)"
# Write the merged catalog entry's description and non-empty categories to "$notes_file".
bun run release publish --notes-file "$notes_file"
```

Publishing does not mutate `releases.json` or `package.json`, commit, or push `HEAD`. The publish command requires clean `main` at freshly fetched `origin/main`, refuses an existing tag or GitHub Release, builds the binary, creates and pushes an annotated tag only, and creates the GitHub Release with supplied notes, the macOS arm64 asset, and the licence and notices of TypeScript, which is part of the app. Do not bypass failed checks. If tag creation or push succeeds but release creation fails, stop and report exact state; do not delete/recreate the tag or blindly rerun. Verify the remote tag and release with `git ls-remote --tags origin "refs/tags/vX.Y.Z"` and `gh release view vX.Y.Z`. The GitHub Release is the release entry.

### Project Structure (Quick Reference)

| Path | Description |
|---|---|
| `src/index.tsx` | CLI entry point — the `review` command, config loading, Ink UI bootstrap |
| `src/core/` | Context, error handling, logger |
| `src/features/review/` | The review: setup, server, agent runs and web UI |
| `src/adapters/` | Config loader, prompt loader, agent, Jira, Git and Git host adapters |
| `src/features/review/ui/components/SettingsPanel.tsx` | Review Settings dialog (General, Prompts, Skills, Appearance, and Features) for global defaults, review prompt presets and versions, catalog-backed agent/model/effort choices, feature flags, and color theme |
| `specs/` | Design docs and architecture notes |
