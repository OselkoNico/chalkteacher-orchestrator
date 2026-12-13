# 0002 · How student events reach the window

Date: 13 Dec 2026

## Decision

Everything the students report (live events, end of turn, live permission requests) goes from the main process to the window through a single channel, `alumnos:lote` (`electron/agents/feed.ts`):

- **Numbered.** Each item carries a `seq` that only grows while the app is open, plus a `run` id that changes every time the app starts.
- **Batched.** Live events are grouped and sent every 50 ms. The end of a turn and permission requests are sent at once, after whatever was pending, so the order is always kept.
- **Remembered.** The main process keeps the last 200 items of the 12 most recently active tasks. When the window loads (or reloads) it asks for them with `alumnos:estado`, together with the list of tasks whose CLI is still running.

The window applies a whole batch in one reducer call (`realFeed`). Each task stores the last `{ run, seq }` it applied, so an item that arrives twice (in the snapshot and in a batch) is skipped. Saving the classroom is throttled (at most every 400 ms) instead of debounced, so it keeps saving while students never stop talking.

## Why

- Before, every line from a student copied the whole classroom state and re-rendered the window. With 5 students at 1,000 events per second the window dropped frames (worst frame 50 ms); with batches it stays at 60 fps (worst frame 17 ms). The reducer alone goes from about 86 ms to about 6 ms for 500 events (`src/core/feed.perf.test.ts`).
- Reloading the window used to mark every running task as "cut off" even though its CLI kept working, and anything sent during the reload was lost.

## Consequences

- A reloaded window keeps running tasks as they are, does not launch their CLI again and catches up without duplicating anything.
- If a task produced more than 200 items while the window was reloading, the oldest ones are not replayed. The end-of-turn result still carries the final files and usage.
