# ADR 0012: Keep only the review

- **Status:** Accepted
- **Date:** 2027-01-01
- **Supersedes:** [ADR 0001](0001-registry-backed-plain-help.md), [ADR 0004](0004-explicit-per-phase-model-routing.md)

## Context

mole-tools had the commands `commit`, `merge-request`, `worktree-prune`,
`review-babysitter`, `init`, `help` and `review`. Only `review` is in use.

## Decision

Keep `mole-tools review <url>` with all its features. Remove all other commands with their
implementation, and the `Llm` port with its Ollama and Pi adapters, which only `commit`
and `merge-request` used.

- One command needs no registry and no `Feature` interface. `src/index.tsx` defines it.
- An unknown command is an error that shows the usage. Old names get no alias and no
  special message.
- A config file of an earlier version still works. mole-tools ignores the settings that it
  does not know, and a save from Settings keeps them in the file. Saved prompt files stay
  on disk.
- A start without a config file still writes a default one.
- `gitHostFor` takes only the provider. Each `gh` call of a review names the host of its URL,
  so the adapter for each GitHub host of ADR 0008 is gone.

## Consequences

- A removed command comes back only from Git history.
- `GitHost`, `Vcs` and `UiPort` have only what the review uses.
- Notes in earlier ADRs about `commit`, `merge-request` and `review-babysitter` are
  history.
