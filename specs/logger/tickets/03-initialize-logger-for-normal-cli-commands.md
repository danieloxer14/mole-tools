# 03 — Initialize logger for a review

## What is implemented

Every `mole-tools review` has one durable logger run from before configuration loading until after the review ends. `--help`, `--version` and an unknown command create no log.

## Blocked by

02 — Durable per-run JSONL log sink

## Status

implemented in source; focused logger test coverage remains open

## Acceptance criteria

- [ ] A review initializes one logger run before `loadConfig()` is called.
- [ ] The logger is flushed/closed on successful completion and every thrown/error-handled completion path.
- [ ] Configuration loading failures are eligible for logger events because initialization precedes config loading.

## Implementation notes

- The source spec is `specs/logger/logger.md`.
- `src/index.tsx` owns the logger lifecycle; `src/app.tsx` owns Ink mounting.

## Out of scope

- A context logger or coupling the singleton to context.
- New user-facing logging configuration or output.
