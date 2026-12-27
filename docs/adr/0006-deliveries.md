# 0006 · Recoverable deliveries, integration and measured usage

Date: 18 Dec 2026

## Decision

**Trash instead of deleting.** Discarding an idea or a delivery moves it to the Trash and remembers where it came from (`trashFrom`). The worktree, the branch and the checkpoint refs stay until you delete them for good; nothing expires on its own. This replaces the discard rule in [ADR 0004](0004-checkpoints.md). Restoring checks that the folder and branch still exist and puts the task back as an idea or in Review, without starting a CLI. Deletions made before this change cannot be recovered.

- Removing the files and updating SQLite are separate steps. Before removing the worktree, a temporary Git ref records the branch tip. If the app stops halfway, a retry only deletes the branch when its tip is still the recorded one; if the branch moved, it is kept and you check it by hand.

**Ideas have no AI until they go to the blackboard.** An idea written by hand in the Idea chest, from a template or by the teacher (unless you name an AI) is stored with an empty `providerId`. You pick the AI when you send it to the blackboard or schedule it. Every other task still needs one.

**Integration is a separate step after approval.** Approving records the full commit and the base branch; the engine treats the task as done and releases its dependants. Whether it is integrated is checked on demand against the local base: ancestry proves it; a missing branch, a moved branch or a tree that only matches after a squash is shown as "to check", and the manual commands stay available. A report without changes needs no merge.

- Merge, publish, draft PR, CI and branch cleanup are independent buttons, each enabled only after the step it depends on. Each one shows what it will do, where and with which commit, asks for confirmation, and checks the checkout again right before running.
- Your Git hooks run as usual on merge and publish. If the delivery changes the folder `core.hooksPath` points to (such as `.husky`), they are skipped that time and the confirmation says so, so code written by a student never runs as your hook.
- Publishing never forces and only pushes the task branch. GitHub actions need a single GitHub `origin` (an SSH alias such as `github.com-personal` counts) without credentials in the URL and a signed-in `gh`.
- The draft PR description is built by the app, without a model: the student's final summary and the tests recorded from their commands, in the app's language. If you went back to an earlier checkpoint, those describe another version, so it lists the changed files instead. It never includes your literal request to the teacher, local folders are removed and `@names` are written as code so nobody is notified. The confirmation shows the start of the text. An existing PR is never rewritten.
- The app remembers, per repository, task and approved commit, when each operation ran and a short result (state, PR URL, CI outcome). They are observations that can go stale; inspect again before acting. Raw CLI output and credentials are not stored.

**Preferences live in SQLite.** Templates, desktop alerts and quiet hours, shortcuts, budgets, classroom name and accent, reviewed files and integration records are stored as `pref:` settings next to the classroom (`src/core/prefs.ts`), and the window loads them before it renders. Only how the window looks (panel widths, language, theme, scale) stays in `localStorage`, because it is needed before the bridge answers. The window tells the main process its language when it opens, and the main process keeps it in a small `idioma` file (`electron/language.ts`), so system dialogs, permission requests and live notices match even before there is a window or if the database can't be read. Values saved in `localStorage` by an earlier build move to SQLite once.

**Usage is measured per turn.** Each reported turn is stored with its completion time and deduplicated by id. Old totals without a date are kept but stay out of period filters. Day and week boundaries follow local time. Task budgets count input and output without cached tokens. Missing dollar estimates stay unknown. Thresholds are local warnings that never pause work. Saved classrooms include usage rows since the start of the previous week, so periods can be compared without opening them. No model is queried to fill charts, and interrupted turns without final usage cannot be reconstructed.

**Desktop alerts are off by default.** When you turn them on you choose which events alert you. The optional quiet window starts at 22:00–08:00 and can be changed; it never mutes the teacher chat.

## Why

- Deleting a worktree with uncommitted work on one click was the riskiest action in the app.
- Approval and integration are different facts: a branch can be approved and never merged, or merged after a squash. Mixing them would release dependants or hide work.
- An idea is a note for later; choosing the AI makes sense when it is about to run.
- Keeping preferences with the classroom means they survive a profile reset and travel with the app's data.

## Consequences

- A retained worktree uses disk space and can contain sensitive local edits until you empty the Trash.
- Integration results can be out of date; the panel shows when each was observed.
