# mole-tools: architecture

mole-tools is a review tool. `mole-tools review <url>` shows a GitLab merge request or a
GitHub pull request in a local web UI. What the review does is in
[the interactive review spec](../review/interactive-review.md).

## Stack

| Concern | Choice |
|---|---|
| Language and runtime | TypeScript on Bun |
| Binary | `bun run build` (`scripts/build.ts`): one file for macOS arm64, with its own check |
| Command line | cac, with the one command `review` |
| Terminal output | Ink: the review URL, warnings, and "Press Enter to stop" |
| Web UI | React, Tailwind v4 and shadcn base-luma, served by `Bun.serve` on `127.0.0.1` |
| Config | JSONC file, validated with zod |
| Git | the `git` binary; `glab` or `gh` for the host |
| Agent | the `claude`, `codex` or `omp` binary |
| Tests and lint | `bun test`, Biome |

## Layers

```
src/index.tsx        the command, and the hidden second processes of a review
src/core/            Context (composition), errors, logger
src/features/review/ setup, server, agent runs, web UI
src/ports/           interfaces: Vcs, GitHost, IssueTracker, ReviewAgent, UiPort
src/adapters/        git, glab, gh, Jira, agents, config, prompts, skills, flags, Ink
src/shared/          pure functions
```

The review reaches Git, the host, Jira, the agent and the terminal through the ports.
`src/core/context.ts` wires the adapters. Tests use the fakes in `test/fakes/`.

## Compile

Ink works in a compiled Bun binary: see [the spike](spike-ink-bun-compile.md).
`react-devtools-core` must be installed, because the bundler resolves the optional import of
Ink. `scripts/check-build.ts` runs the compiled app and asks for each file of the page.

## Install and release

`install.sh` downloads the binary of the latest GitHub release to `/usr/local/bin`.
`scripts/release.ts` publishes a release; the steps are in the README.
