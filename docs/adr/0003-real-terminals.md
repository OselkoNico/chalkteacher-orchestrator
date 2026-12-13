# 0003. Real terminals with node-pty and xterm.js

Date: 2026-12-13

## Context

You wanted a real, interactive terminal in the app, not a read-only log. The students' CLIs run headless and report structured events (tools, files, tokens, permissions) that draw their chat, cards and usage; showing their CLI in a terminal would lose all that. So there is one terminal, in its own tab of the project panel next to the teacher's chat: a separate shell you type into, to start things in the repository. A first version gave every student one in their task folder; it was dropped because it added nothing to what their chat already shows.

## Decision

- **node-pty 1.1** opens a login shell (`$SHELL -l`) in the project repository. The window can't choose the folder; the main process does.
- **xterm.js 6** with the fit addon draws it in the window. A shell keeps running when you switch views and keeps its last ~200 KB of output, which is replayed when you come back. Quitting the app closes every shell.
- node-pty ships N-API prebuilds that work in Electron without recompiling, so Forge skips rebuilding it (`rebuildConfig.ignoreModules`). Vite leaves it out of the main bundle (`external`), a Forge hook copies it into the app, and it stays outside the asar because its `spawn-helper` must be executable.
- node-pty publishes `spawn-helper` without the execute bit on macOS, so `npm install` runs `scripts/fix-node-pty.mjs` to set it.
- The CSP now allows inline styles (`style-src 'self' 'unsafe-inline'`), because xterm.js writes its styles in `<style>` elements. Scripts are still only the app's own and the page can't connect anywhere, so an injected style has nowhere to send anything.

## Consequences

- One native module in the app. Packaging is covered by a test of the packaged app that opens a terminal and runs a command.
- The terminal works on your real repository, not a copy: what you run there changes your code. The teacher's model never uses it.
