# Chalkteacher

[Español](README.es.md) · **English**

A Mac desktop app that runs AI coding agents as if they were a class. You are the **principal**. The **teacher** plans the work with you in a chat. The **students** are the official Claude Code and Codex CLIs, working in parallel on your computer with your own subscription. The **blackboard** shows who is doing what, and nothing is committed until you approve it.

<!-- Presentation video (English): goes here. -->

**Contents:** [How it works](#how-it-works) · [Screenshots](#screenshots) · [Getting started](#getting-started) · [The teacher](#the-teacher) · [The blackboard](#the-blackboard) · [The students](#the-students) · [Permissions](#permissions) · [Review and Git](#review-and-git) · [Work tools](#work-tools) · [Usage and limits](#usage-and-limits) · [Settings and shortcuts](#settings-and-shortcuts) · [Security and privacy](#security-and-privacy) · [Under the hood](#under-the-hood) · [Later on](#later-on)

## How it works

1. **You talk to the teacher.** You explain what you want, and they read the project and draft a task card with you: what to do, when it counts as done, which files or area, and who does it.
2. **The task goes to the blackboard.** A free student picks it up and works in their own copy of the repository, on their own branch. Your working copy is not touched.
3. **You watch or you don't.** Each student's session shows live what their CLI says, the tools it uses and the files it edits. If they need something risky, they ask you first.
4. **You review the delivery.** You see the diff, the tests the student actually ran and the tokens spent. You approve it, request changes or discard it.
5. **You integrate it when you like.** Merging, publishing the branch and opening a PR are separate steps, each with its own confirmation.

Handing out tasks, waiting and every status notice are plain code, not a model, so they spend no tokens.

## Screenshots

![The classroom: the teacher's chat, the students on the left and a delivery to review on the right](docs/capturas/aula.webp)

| The blackboard                                                    | School settings                                                                     |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| ![The blackboard, one section per AI](docs/capturas/pizarra.webp) | ![School settings: name, language, appearance and more](docs/capturas/ajustes.webp) |

| Reviewing a delivery                                                     | The built-in browser                                                                                                     |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| ![Full review of a delivery, with its diff](docs/capturas/revision.webp) | ![The browser next to the chat, with a button pointed at and the change request](docs/capturas/navegador-integrado.webp) |

_The screenshots use made-up data. The interface comes in English and Spanish._

## Getting started

You need a Mac, Node.js 24 LTS (`nvm use` picks it up from `.nvmrc`) and the [Codex](https://github.com/openai/codex) and [Claude Code](https://docs.anthropic.com/claude-code) CLIs, installed and signed in.

```bash
npm ci
npm run app
```

The app starts with an empty classroom. Choose your project in the sidebar (a folder, or a repository cloned from GitHub), hire its teacher and tell them what you want to build.

> Only use Chalkteacher on your own repositories: Claude Code loads the hooks and MCP servers that a repository brings with it.

### Installing the app

To use Chalkteacher as a normal Mac app instead of running it from the code, build its installer on your Mac:

```bash
npm ci
npm run dist
```

This leaves `out/make/Chalkteacher-<version>-<arch>.dmg` (`arm64` on Apple silicon). Open it and drag Chalkteacher onto Applications.

The app is not signed with an Apple Developer certificate yet, so macOS blocks it the first time you open it. To allow it once:

- **macOS 15 Sequoia or later:** open Chalkteacher, close the warning, then go to **System Settings > Privacy & Security** and click **Open Anyway** next to the Chalkteacher message.
- **macOS 14 or earlier:** right-click (or Control-click) Chalkteacher in Applications, choose **Open** and confirm.

The installed app keeps its data in `~/Library/Application Support/Chalkteacher`. `npm run app` uses a separate folder (`~/Library/Application Support/chalkteacher-orchestrator`), so trying out changes never touches the classrooms of the app you actually use. Both can be open at the same time.

## The teacher

Each project has its own teacher. When you hire one you choose their animal, the AI they think with (Claude Code or Codex), the model and the effort. You can change all of it later from the gear on their card.

- **Read-only while chatting.** They read the repository to prepare the task, but they don't edit, run commands or load MCP servers.
- **Task cards you confirm.** Each card goes to the blackboard, to the idea chest or to a date and time, and only when you press its button or say yes. Your words reach the student verbatim.
- **They do the small things themselves.** If a change isn't worth handing out, the teacher does it under the same rules as a student: own branch, same permissions and your review. You can follow it live in **Their work**.
- **Memory you can edit.** One layer about how you work (shared by every project) and one about this project. Both are capped in size and stored by the app, so they survive a change of AI.
- **Conversation history.** The last 30 conversations of each project are kept to reread. When a conversation gets heavy, the app compresses it without calling a model.
- **Personality.** Direct, teaching, friendly or demanding. It only changes how they talk to you.
- **Project skills.** They see a summary of the skills in `.claude/skills` and `.agents/skills`, and read one in full only when a task needs it.
- **Slash commands.** Type `/` to see them: `/clear`, `/compact`, `/model`, `/effort`, `/resume`, `/skills`, `/status`, `/usage`… They follow the names of the teacher's CLI and the app handles them, at no token cost.
- **Free answers.** "How's it going?", "approve T1", "activate T4" and "which files do they touch?" are answered by code.
- **Notices as cards.** Permissions, deliveries and failures show up in the chat with their buttons, and fold into one line once answered.

**Several classrooms.** You can have up to three teachers, each with their own project, blackboard and conversations, and switch between them with a click. A classroom can go on vacation (it stays paused) and a teacher can be moved to another project or retired.

## The blackboard

There is one section per AI, with the columns Ready, In progress, Blocked, In review and Done. You can also group it by status, student or dependencies, search it and set priorities.

- **In parallel, without clashes.** Independent tasks run at the same time. Tasks in the same area of the project take turns, and one that depends on another waits until you approve that one.
- **Idea chest.** For things you don't want to start yet. Write ideas by hand, from a template or with the teacher; you pick the AI when you send them to the blackboard.
- **Scheduled.** Tasks that start at a set time or when another one finishes.
- **Automations.** Tasks that repeat ("every Monday at nine, list the TODOs"), at most once an hour. They can be paused, resumed, run now or deleted, and a run is skipped while the previous task is still open. The app has to be open.
- **Trash.** Discarded ideas and deliveries keep their folder, branch and checkpoints until you delete them for good.
- **Inbox.** Everything waiting for you, across all your classrooms.

## The students

Each student has a fixed desk and an animal of your choice, and works through their AI's official CLI.

| AI     | What they can do without asking                                                         |
| ------ | --------------------------------------------------------------------------------------- |
| Claude | Edit files in the task folder, run the tests and look at Git. No commits and no pushes. |
| Codex  | Write inside the task folder, in its own sandbox and without network.                   |

- **Model and effort by level.** The teacher only picks low, medium or high. A table in School settings turns that into a model and an effort for each AI.
- **Tests first.** If the app can tell how the project's tests are run, the student starts with the test.
- **Plan before touching anything.** On delicate tasks you can ask for a plan first. You answer **Go ahead**, **Change the plan…** or **Stop**.
- **Phases.** You see whether they are exploring, implementing or checking.
- **Work isn't lost.** If the app closes halfway, it offers to resume the task in the same folder and session. It also warns you before quitting while someone is working.
- **Limits.** A turn stops after 30 minutes, and going over the level's token budget (150k, 500k or 1.5M, not counting cache) needs your permission. Codex only reports its tokens at the end of each turn.

## Permissions

Fixed rules decide, not the model:

- **Always forbidden:** `sudo`, commits and pushes by a student, publishing packages, writing or deleting outside their folder, secrets and keys, Git hooks, Mac settings and running downloaded code. You aren't even offered the option to approve these.
- **Needs your permission:** installing packages, using the internet, reading outside their folder, deleting whole folders, starting servers or touching a file another student is changing.
- **Allowed:** everything else, inside their folder.

Each request says what they want to do in plain words, why, and the exact command. You can approve it, deny it or give another instruction.

Each project has a level for what needs permission:

| Level           | What it approves on its own                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------ |
| Strict          | Nothing.                                                                                               |
| Smart (default) | Low-risk actions, such as installing what the project already requires, and whatever your rules cover. |
| Trusting        | Almost everything. It still asks about deleting folders, chained commands, file clashes and budget.    |

If you approve the same thing twice, the app suggests a rule. Whatever gets approved automatically is logged in the history with the reason.

With Claude, a guard checks every tool call before it runs and waits for your answer. Codex can't be paused mid-turn, so it relies on its sandbox plus a watcher that stops the CLI if a forbidden command appears, and it asks at the end of the turn.

## Review and Git

- **Full review** in the center of the window: files, unified or split diff, and marks for what you have already reviewed. Very large deliveries are paginated.
- **What was really tested.** The test commands the student ran and how the last run went, not what their summary says.
- **Line comments.** Click a line, write what should change and send it all back with **Request changes**. The same student continues in the same session.
- **Checkpoints.** Every delivery with changes is a snapshot. You can compare them and go back to an earlier one without losing the current state.
- **Second opinion.** The other AI can review the diff. It is optional and uses quota, so it asks first.
- **Approve and commit** commits on the task's branch.
- **Integration.** Compare, merge, publish, open a draft PR, check CI and remove the branch. Each step is enabled after the one it depends on, and says what it will do before doing it. GitHub steps use your `gh` session.

## Work tools

- **Built-in browser.** Open your app on localhost next to the chat, click **Point**, choose an element or an area and say what should change. The teacher gets your words with the selector and the HTML. It only opens addresses on your computer.
- **Files and editor.** Browse the project, see what changed, edit and save, or open the file in your own editor (Zed, VS Code…). You can attach a selection to your message to the teacher.
- **Terminal.** A real shell in your repository, in its own tab of the project panel. Only you type in it.
- **Open ports.** The servers that students or your terminal have running, with buttons to open or stop them.
- **Voice dictation.** With local Whisper, which transcribes on your Mac without sending the audio anywhere, or with macOS dictation.
- **GitHub.** Search your repositories and clone one as a new project.
- **Coffee button.** Keeps the Mac and its screen awake while the class works.

## Usage and limits

- The status bar shows how much of each AI's 5-hour limit is used, and the weekly one on click, with warnings at 80% and 95%. The data comes from what the CLIs already report; if there is none, it says "no data".
- Each task shows its tokens, and its estimated cost when the CLI gives one.
- School settings break usage down by day or week, per project or for all classrooms. You can set a budget that warns you without stopping the work.

## Settings and shortcuts

In **School settings** you change your name, language (English or Spanish), light or dark theme, compact mode, scale, animations, classroom name and color, desktop notifications with quiet hours, dictation, code editor and the levels table. It also shows the installed CLI versions and updates them.

Changing the language affects the interface. What the teacher and students write with their model stays in Spanish for now.

| Shortcut (⌘ or Ctrl) | What it does                         |
| -------------------- | ------------------------------------ |
| `K`                  | Find actions, tasks and classrooms   |
| `P`                  | Find a file                          |
| `Shift` + `F`        | Search past conversations            |
| `B`                  | Focus mode                           |
| `J`                  | Terminal                             |
| `1` · `2` · `3`      | Teacher's chat · Blackboard · Review |

All of them can be changed in settings.

## Security and privacy

- **Your accounts stay in your CLIs.** The app launches the official programs and never reads or stores credentials. What the agents read is sent to their provider, just as when you use the CLI in a terminal.
- **Your data stays on your Mac.** Classrooms, conversations, memory and preferences are saved in SQLite, in the app's data folder.
- **Locked-down window.** Sandbox, context isolation, no Node, a strict CSP, no external navigation, and a closed list of messages validated with Zod.
- **Isolated browser.** The page you open can't reach the app, save cookies to disk, download files or ask for permissions.
- **Git hooks under control.** A task commit doesn't run hooks. Your hooks do run when you merge or publish, unless the delivery changed them.
- **Dependencies.** Exact versions, `npm audit` in CI, Dependabot and GitHub Actions pinned by commit.

## Under the hood

Electron, React, TypeScript, Vite, SQLite, Zod, CodeMirror and xterm.js. Tested with Vitest and Playwright.

```
src/
  core/        the engine, without React: tasks, permissions, schedules, limits
  ui/          components and styles (CSS Modules)
  i18n/        interface texts in Spanish and English
electron/      main process: window, SQLite, Git, terminal, browser, dictation
  agents/      launches Claude Code and Codex, with their worktrees and the guard
e2e/           interface tests in the browser
e2e-app/       tests of the packaged app
docs/adr/      architecture decisions
```

The engine is a pure function, `reducer(state, action) → new state`. Each task runs in its own Git worktree, and checkpoints are commits kept outside any branch. The reasons behind the main decisions are in [`docs/adr/`](docs/adr).

| Command            | What it does                                    |
| ------------------ | ----------------------------------------------- |
| `npm run app`      | Opens the desktop app                           |
| `npm run package`  | Builds the app into `out/`                      |
| `npm run dist`     | Builds the `.dmg` installer into `out/make/`    |
| `npm run dev`      | Interface only, in the browser (without agents) |
| `npm run check`    | Types, lint, formatting and unit tests          |
| `npm run test:e2e` | Interface tests                                 |
| `npm run test:app` | Packages the app and tests it                   |

The tests use fake agents, so they spend no tokens. The app itself has no demo mode.

## Later on

What is planned, in no particular order:

- **More AIs.** Open Chalkteacher to other agents with a CLI, such as OpenCode or Gemini CLI, on top of a shared adapter base, so that adding one means writing only its adapter.
- **Mobile app.** First, push notifications through ntfy. Then, a private web app with the Blackboard and Review, behind Tailscale.
- **Computer use.** Let agents work with other apps on the computer.
- **Remote execution.** Run the students on another machine.
- **Extended GitHub synchronization.**
- **Plugins.**
- **Several keys per provider.**
- **Hibernating idle students.**
- **Scripts that chain tools.**

## License

Copyright © 2026 Osel Francisco Nicolás Benitez. All rights reserved.

You may download and use Chalkteacher free of charge, including for work. You may not modify, redistribute, sell or decompile it, except where the law allows. The source code is public so that it can be read, not reused. Chalkteacher is provided as is, without warranty. The full terms are in [`LICENSE`](LICENSE).

Third-party components keep their own licenses. Their notices ship inside the app, in **Settings > About > Third-party licenses** (generated from the production dependencies with `npm run licenses`, plus Electron's and Chromium's own notices).
