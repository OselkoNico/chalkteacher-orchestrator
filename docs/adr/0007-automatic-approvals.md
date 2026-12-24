# 0007 · What the app approves on its own

Date: 24 Dec 2026

## Context

Asking for everything makes people click «allow» without reading, so the app approves some requests by itself. That only works if each of them is checked against what it really does, not just against the name of the program.

## Decision

- **Read-only commands** run without asking only when the program, its options and every path are known to be harmless and stay inside the task folder. Reading elsewhere asks, and anything the app cannot resolve is left to the student's CLI, never approved.
- **Installing the project's dependencies** is approved in Smart only when the main process has compared the manifests with the branch's last commit and they are identical. If installing also runs scripts from the repository, the whole folder must be unchanged. The student cannot set that mark, and the app asks when in doubt.
- **One question at a time per task**, so an answer always belongs to the request on screen.
- **The app's own Git plumbing runs without hooks.** Yours still run when you merge or publish, as described in [0006](0006-deliveries.md).

## Consequences

Some commands that used to go through now ask, such as `npm install` in a project with a `prepare` script when the student has already changed files. This is a check on commands, not a sandbox: tests and scripts still run with your permissions.
