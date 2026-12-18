# 0004. Checkpoints as git commits outside any branch

Date: 2026-12-15

## Context

After "Request changes", a student can make a delivery worse. You wanted to undo it and go back to an earlier delivery without discarding the task, its folder or its CLI session.

## Decision

- When a turn ends with changes, the app snapshots the task folder: `git add -A`, `git write-tree` and `git commit-tree` with HEAD as parent. The commit is not on any branch; it is kept alive by a ref of its own, `refs/chalkteacher/checkpoints/<branch>/<sha>`, so `git gc` doesn't remove it and it doesn't show up in your branch list.
- The engine stores the delivery's checkpoint in the task (`checkpoints`, at most 12) only when the task goes to Review and the folder changed since the last one. Snapshots of turns that stop for a permission are not listed.
- Going back runs `git read-tree -u --reset <sha>` in the task folder: index and files match the snapshot, files that weren't there are removed and ignored files are left alone. The branch and its history are not touched. Before that, if the current tree isn't already a checkpoint, it is saved as another one ("Before going back"), so going back can always be undone.
- The main process only restores commits under that task's refs, never any sha the window sends.
- Approval removes checkpoint refs. Discard retains them until permanent deletion (see [ADR 0006](0006-deliveries.md)).

## Consequences

- No extra copies of the folder on disk: snapshots share git's object store with the repository.
- The student's CLI session still remembers the changes it made. That's why the next "Request changes" starts by telling them their folder was rolled back and to look at `git diff`.
