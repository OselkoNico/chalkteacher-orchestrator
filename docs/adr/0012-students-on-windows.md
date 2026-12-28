# 0012 · Students on Windows

Date: 28 Dec 2026

## Context

A student only works if its commands run in a sandbox ([0009](0009-student-sandbox.md)). Claude Code has none on native Windows (only inside WSL2). Codex has its own, with several modes. We tried them with Codex 0.180 on Windows Server 2025, against a fake model:

- With no mode chosen, `codex exec` refuses every command.
- `unelevated` stops writes outside the folder, but programs can still reach the internet.
- `elevated` runs commands as a separate user, with no internet and no writes outside the folder. Its one-time setup needs administrator permission.
- `mxc` needs a newer Windows than most people have.

Codex also gives that user access to the task folder in the background. Until it finishes, commands silently run in `C:\`.

## Decision

- On Windows only Codex students work. Claude Code can still be the teacher, which only reads.
- The app always launches Codex with the `elevated` sandbox, unless the person's own configuration already uses `mxc`.
- Settings has a button that runs the one-time setup. Without it, Codex tasks don't start and say why.
- Before each turn, the app waits until the sandbox can see the task folder.
- PowerShell and cmd commands are translated to the words the blacklist already knows (`Remove-Item -Recurse x` is `rm -r x`), so there is a single list of rules. What can't be known beforehand is asked, not allowed.

## Consequences

- The person approves one Windows administrator prompt.
- Each Codex turn starts a second or two later on Windows.
- Claude students on Windows would need WSL2. That is a separate decision.
- `npm run test:codex` checks this with the installed Codex, without an account. CI runs it on Windows.
