# 0010 · Tasks wait at the usage limit

Date: 27 Dec 2026

## Context

The app shows the 5-hour and weekly limits of each AI (ADR 0001), but handed out tasks without looking at them. A task started with almost no limit left stops halfway.

## Decision

**From 95 % of either limit, an AI starts no task from the blackboard.** The task shows as blocked, with the reason and the reset time, and starts on its own once the limit resets. If both limits are full, it waits for the later one.

- It covers every start from the blackboard: new tasks, scheduled ones, retries, requested changes and the teacher's own tasks.
- Work under way is not stopped. Answering a permission or resuming an interrupted task still works.
- **With no data, nothing waits.** Codex does not always report its limits, and a missing number is not a full one.
- **Start now** skips the wait for one task. Claude's figure only updates when Claude works from the app, so it can be out of date.

The limits are passed to the engine with each action and are not saved with the classroom: they belong to the account, not to the project.

## Consequences

- When a turn ends, the app reads Codex's limits before reporting it as finished, waiting two seconds at most. Otherwise the next task could start on the old figure.
- If a CLI gives a percentage without a reset time, it counts for the length of its window (5 hours or 7 days) and then expires.
