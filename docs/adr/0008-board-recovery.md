# 0008 · Reading a damaged board

Date: 24 Dec 2026

## Decision

**One unreadable piece never empties the board.** When a saved classroom does not pass its schema, each task, student, log entry and setting is checked on its own. What cannot be read is moved, exactly as it was, to the `apartadas` table, and the rest loads. The same applies to the boards of your other projects. The app tells you what it set aside.

- Before changing anything, the whole database is copied to `backups/` in the app's data folder.
- A task that was waiting for one set aside goes to the Idea chest, so nothing starts without knowing whether the previous work was finished.
- The number of a task set aside is not reused: its branch and folder are still there.
- If the permission settings cannot be read, the level becomes Strict.

**If the board cannot be read at all, nothing is saved over it.** The app says so and closes.

**One backup a day.** The first save of each day copies the database first; the last seven are kept. Retiring a teacher therefore leaves their board in the backups for a few days.

## Consequences

There is no screen to restore a backup yet: with the app closed, replace `chalkteacher.db` with the copy and delete the `-wal` and `-shm` files next to it.
