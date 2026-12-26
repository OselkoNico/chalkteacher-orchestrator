# 0009 · Claude students in a sandbox

Date: 26 Dec 2026

## Context

The guard judges the text of a command, but `npm test` runs code the student has just written. Codex students already work inside their CLI's sandbox. Claude Code has one too, off by default.

## Decision

**The app turns on Claude Code's sandbox** in the settings it passes with `--settings`, next to the guard's hook. Commands, and everything they start, write only to the task's folder and a temporary one, and have no internet access beyond what your own Claude Code settings allow.

- If the sandbox cannot start, the student does not work, instead of working without it.
- Being in the sandbox approves nothing: the guard and the permission rules decide as before.
- Localhost is open, because many tests start a server.
- Claude Code also filters its calls to HTTP hooks, so the guard's address is on the allowlist. Without it, every tool is blocked.

**Only the guard takes a command out of the sandbox, and only after a yes.** Approved installs and downloads leave it, because they need the network. If the student asks to run anything else outside, you are asked every time: no level or rule covers it. Claude Code asks again before leaving the sandbox, so the guard also answers `PermissionRequest`, once and only for the exact command that was approved.

**The teacher runs with `--setting-sources user`.** The repository's hooks, environment and helper programs are not loaded. Its `CLAUDE.md` and rules are not either, so the app reads them (`projectNotes.ts`) and adds them to the instructions, following `@` imports only inside the project.

**Students still load the project's settings**, because that is also how they get its `CLAUDE.md`, rules and skills. Hooks and MCP servers run outside the sandbox, so the app warns before opening a project that brings them.

## Consequences

- Tests that need the internet, or that open a browser, can fail inside the sandbox. The student has to ask to run them outside.
- Anthropic describes this sandbox as protection against mistakes, not as a complete security boundary.
- `CLAUDE.md` files in folders above the repository no longer reach the teacher.
- `npm run test:claude` checks all this with the installed Claude Code against a fake API, without a session or tokens. CI does not run it.
