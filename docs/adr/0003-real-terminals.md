# 0003. Real terminals with node-pty and xterm.js

Date: 2026-12-13

## Context

Each student and the teacher needed a real, interactive terminal, not a read-only log. The students' CLIs keep running headless with their JSON streams; the terminal is a separate shell that you type into.

## Decision

- **node-pty 1.1** opens a login shell (`$SHELL -l`) in the student's task folder (its worktree) or, for the teacher and for a student with no task, in the project repository. The window only says which agent and which task; the main process picks the folder.
- **xterm.js 6** with the fit addon draws it in the window. A shell keeps running when you switch views and keeps its last ~200 KB of output, which is replayed when you come back. Quitting the app closes every shell.
- node-pty ships N-API prebuilds that work in Electron without recompiling, so Forge skips rebuilding it (`rebuildConfig.ignoreModules`). Vite leaves it out of the main bundle (`external`), a Forge hook copies it into the app, and it stays outside the asar because its `spawn-helper` must be executable.
- node-pty publishes `spawn-helper` without the execute bit on macOS, so `npm install` runs `scripts/fix-node-pty.mjs` to set it.
- The CSP now allows inline styles (`style-src 'self' 'unsafe-inline'`), because xterm.js writes its styles in `<style>` elements. Scripts are still only the app's own and the page can't connect anywhere, so an injected style has nowhere to send anything.

## Consequences

- One native module in the app. Packaging is covered by a test of the packaged app that opens a terminal and runs a command.
- The teacher's terminal works on your real repository, not a copy: what you run there changes your code. The teacher's model never uses it.
