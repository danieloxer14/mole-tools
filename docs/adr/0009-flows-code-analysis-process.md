# ADR 0009: TypeScript analysis for Flows in a second process

- **Status:** Accepted
- **Date:** 2026-12-31
- **Scope:** `mole-tools review`, Flows

## Context

Flows shows which changed code calls or uses other changed code. An agent alone gave wrong
call links in about half of the checked cases. The links must come from the code.

The user must not install anything. mole-tools is one compiled file. The analysis must
write nothing to the reviewed repo and use no network.

On the test changes, the TypeScript compiler needed 4 to 12 seconds and 1.1 to 4.1 GB of
memory. This is too much for the process that serves the review.

## Decision

1. `typescript` becomes a normal dependency, at the exact version 5.9.3. It is part of the compiled app, with its library types.
2. The app starts itself again with the hidden command `__flows-code`. The input is JSON on stdin, and the output is JSON on stdout.
3. The parent stops this process after 30 seconds, or when it uses more than 4 GB. It reads the memory each second.
4. The analysis reads only the changed files, the files that name them, and what these import. It does not read installed packages.
5. When there is no result, the build of the flows goes on without links from the code, and the page says why.
6. The release has the licence and the notices of TypeScript, from `licences/`.
7. The compiler is a second file in the compiled app. Bun reads all of a file before it runs it, so without this each command starts about 60 ms later. `splitting` of Bun would do the same, but Bun 1.3.14 then loses a file of the page, and the page is empty.
8. `scripts/build.ts` starts the app that it made. It asks for each file of the page, and starts the analysis. When one is missing, the build fails, and so does the release.

The hidden command is not in the help and is not a public interface.

## Alternatives considered

| Alternative | Rejected because |
|---|---|
| A Bun worker in the server | It shares the memory of the server. It has no own limit, and the server stops with it. |
| CodeGraph, cut down | It supports more languages, but found 13 of 16 calls, and lost the full path. It also needs an index in the repo folder. |
| code2graph | It adds 52 MB and confuses functions with the same name. |
| TypeScript 7 | It is a native program of about 26 MB. Nobody tested it here. |
| A language server of the user | The user must install and set it up. |
| Let the agent run a tool | The app would still have to check each answer. |

## Consequences

- The app grows by about 10 MB, from 85 to about 95 MB.
- Only TypeScript and JavaScript have links from the code.
- A very large repo can reach the memory limit. The user then has flows without cards.
- TypeScript 5.9 will get old. The move to version 7 needs a new decision.
