# Changelog

## Unreleased

- **A three-step welcome.** The first screen takes you through checking your AIs, choosing a project and hiring its teacher. It shows which AI is ready, missing or signed out, with the command to sign in.
- **Permissions in one line.** The teacher's chat and the blackboard no longer repeat the whole request. Answer takes you to it in the Review panel, or opens the Inbox from the blackboard.
- **Chalkteacher on Linux.** `npm run dist` builds a `.deb` for Debian, Ubuntu and their relatives. The app tells you if the Claude students' sandbox is missing or blocked, and how to fix it, finds open ports without extra programs, and explains how to set up dictation there.
- **Shortcuts and texts for each system.** Shortcuts show as Ctrl outside a Mac, the window has its own icon there, and the texts no longer assume you are on a Mac.

## 1.1.0 (2026-12-27)

### Security

- **Claude students work in a sandbox.** Their terminal commands, and the tests and scripts those run, can only write to the task's folder and have no internet access, as Codex students already did. Servers on localhost still work. If a command needs more, the student asks you, and no permission level or rule approves that on its own. ([#83](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/83))
- **The teacher ignores a project's Claude Code settings.** Talking to a teacher never runs hooks from the repository. The app still gives the teacher its `CLAUDE.md`. If a project brings hooks or MCP servers, the app also tells you before opening it. ([#83](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/83))

### Improvements

- **Answer permissions from the Inbox.** Approve, deny or give another instruction to any student in the open classroom without leaving the list. Requests from other classrooms still take you there. ([#85](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/85))
- **Full review opens with the diff.** The changes load on their own, with the files on the left, and the buttons to approve, request changes or discard stay in view. ([#82](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/82))
- **Tasks wait when an AI is at its limit.** At 95 % of its 5-hour or weekly limit, an AI starts no more tasks from the blackboard. They wait and start on their own when the limit resets. Work already under way continues, and Start now skips the wait. ([#88](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/88))
- **Know when an AI is signed out.** The app asks Claude Code and Codex whether they are signed in, and warns you in the status bar if one is not. Settings › Installed CLIs shows the command to sign in, and the warning goes away when you come back to the window. Meanwhile, that AI's new tasks wait on the blackboard and start on their own once you sign in; Start now skips the wait. ([#89](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/89), [#90](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/90))
- **Draft PRs that explain themselves.** The description now has the student's summary and the tests they ran, with their results, instead of just the task number. You see how it starts before the PR is opened. ([#86](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/86))
- **Desktop alerts that tell you something.** They say what happened and in which task, and permission requests and deliveries now alert you by default. If you had turned one off, it stays off; you can change them in Settings. ([#82](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/82))

### Fixes

- **Readable light theme.** Code in reports, permission requests, interrupted tasks and AI labels no longer fade into the background. ([#82](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/82))
- **Publish with an SSH alias.** Publish, Draft PR and CI now work when the project's `origin` uses an alias such as `github.com-personal`, handy if you have more than one GitHub account. ([#87](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/87))
- **System dialogs in English.** With the app in English, the dialogs before you quit, retire a teacher, open a project or merge, and the errors about files, cloning, Git and updates, no longer come out in Spanish. ([#91](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/91))
- **Permissions, live notices and activity log in English.** With the app in English, what a student asks for and why, the notices in their session, the rules you save and the activity log are in English too. What is blocked or asked has not changed. Entries saved before this update stay in the language they were written in. ([#92](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/92))
- **Approved tasks fit in the Review panel.** The card no longer runs off the right edge, so its buttons and the pull request link are always in view. ([#87](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/87))

Your data stays where it was: install the new version over the old one.

## 1.0.1 (2026-12-24)

### License

- **MIT License.** Chalkteacher is now open source: you may use, modify and share it, as long as you keep the copyright and license notice. ([#80](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/80))

### Fixes

- **Safer automatic approvals.** The guard is stricter before it approves a student's command on its own, including installs and Git hooks. Anything it is not sure about now goes to you for approval. Updating is recommended. ([#68](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/68))
- **The blackboard is never lost.** If part of a saved classroom cannot be read, the app sets that piece aside and loads the rest instead of opening an empty board. It also keeps daily backups of your classrooms. ([#69](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/69))

### Maintenance

- Electron 45.8.2 and Electron Forge 8.1.2, with their latest security and stability fixes. ([#61](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/61), [#70](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/70))
- Updated Vite, the Kalam font and the development tools. ([#57](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/57), [#58](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/58), [#70](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/70))

Your data stays where it was: install the new version over the old one.

## 1.0.0 (2026-12-18)

First downloadable version: a `.dmg` installer for Macs with Apple silicon, the license and the third-party notices in Settings > About. ([#52](https://github.com/OselkoNico/chalkteacher-orchestrator/pull/52))
