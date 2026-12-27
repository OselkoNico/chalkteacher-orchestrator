# 0011 · Tasks wait when an AI is signed out

Date: 27 Dec 2026

## Context

The app knows whether Claude Code and Codex are signed in, but still started their tasks. Without a session they fail straight away, one after another.

## Decision

**A signed-out AI starts no task from the blackboard.** It works like the usage limit (ADR 0010): the task shows as blocked with the reason, starts on its own once you sign in, and **Start now** skips the wait for one task.

- Only a clear "signed out" from the CLI holds tasks. If the CLI is missing, too old or does not answer, nothing waits.
- If an AI is both signed out and at its limit, the task gives the sign-in as the reason, because that is the one you can fix.
- Nothing starts on its own until the CLIs have answered once after opening the app.
- When a student's run fails, the main process checks the sign-in before reporting it, waiting two seconds at most. Otherwise the next task could start and fail too.

Like the limits, this is passed to the engine with each action and is not saved with the classroom.

## Consequences

- The CLI reports the sign-in saved on the computer. If a session is revoked on the server, tasks may still start and fail.
- After signing in from the app's own terminal, the window never loses focus. Opening Settings checks again.
