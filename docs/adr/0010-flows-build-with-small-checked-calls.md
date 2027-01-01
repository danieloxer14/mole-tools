# ADR 0010: Flows are built with small agent calls that the app checks

- **Status:** Accepted
- **Date:** 2026-12-31
- **Scope:** `mole-tools review`, Flows

## Context

The other generated parts of a review (layers, importance, one pager) use one agent run with
one output. Flows needs steps for each changed line, flows through the code, links to tests,
and texts.

One long run needed 14.5 minutes on the test PR. It missed code, because agents cut long tool
output. It also gave links between steps by their title, and the app could not check them.

## Decision

1. The review server owns one build for each review. It runs in memory, and ends with the CLI.
2. The build uses many small calls, at most 16 at one time. Each one goes through the existing port `ReviewAgent` and `runAgentFileAttempt`.
3. The code is in the message, and not in a file that the agent must read. A message has a size limit.
4. The agent names lines of the code. The app finds the step that has the line, and checks it.
5. A call gets one chance to correct its answer, in the same session. After that, only this part is missing, and the page says so.
6. The app remembers good answers until the build is complete. Retry runs the same build again.
7. Each changed line is in exactly one step. The app checks this, and not the agent.
8. The user can edit one prompt for the full build. The fixed rules of each kind of call come after it.

## Alternatives considered

| Alternative | Rejected because |
|---|---|
| One long run | It was 3 times slower, and less complete. |
| One session for all calls | Calls cannot run at the same time in one session. |
| A prompt for each kind of call | Seven prompts are hard to keep in agreement, and nobody asked for it. |
| A build that goes on after the CLI ends | It needs a second program with its own locks. |

## Consequences

- One build starts many processes of the agent. This can reach the limits of an account.
- The build uses many tokens. The largest test had 11.5 million input tokens, most of them from the cache.
- Equal builds can give other flows. Tests check the rules of the app, and not the words of the agent.
- The calls were tested with Codex only. Claude and OMP need a real test before the release.
