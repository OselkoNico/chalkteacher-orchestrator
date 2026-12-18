# Chalkteacher

A desktop orchestrator for AI coding agents, built around a classroom metaphor.

The screen is split into three areas:

- **Sidebar.** The teacher (Professor Owl, the orchestrator mascot) always sits at the top, together with the blackboard and the class controls. Below are the students (Claude, Codex…), each at a fixed desk that never gets reordered, with a dot showing whether they are working or free.
- **Center, the main area.** The chat with the teacher. Tasks are planned by talking to them: you explain what you want and the teacher drafts the task card with you (what needs doing, when it counts as done and who does it). Clicking a student shows, read-only, what their CLI is doing: what it says, the tools it uses and the files it edits. The blackboard, with one section per AI, also opens here.
- **Project panel**, narrow and collapsible: touched files, running tasks, reviews with their "Approve" button and the history of the whole class. The chat holds only conversation: notifications go here and to the blackboard.

Everything is real: the students work through the official Claude Code and Codex CLIs, and the teacher thinks with whichever one you pick. There is no demo mode.

> Switch between English and Spanish in School settings. The screenshots use fictional classroom data.

## Screenshots

| The classroom                                                      | The blackboard                                                    | School settings                                                                  |
| ------------------------------------------------------------------ | ----------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| ![The classroom, with the teacher's chat](docs/capturas/aula.webp) | ![The blackboard, one section per AI](docs/capturas/pizarra.webp) | ![Settings: model and effort by level, and language](docs/capturas/ajustes.webp) |

**Reviewing a delivery:** comments on diff lines that go back to the same student with "Request changes", and checkpoints to go back to an earlier delivery.

![Reviewing a delivery: checkpoints and a comment on a diff line](docs/capturas/revision.webp)

**The built-in browser:** your app on localhost next to the teacher's chat. Point at a button and say what should change.

![The built-in browser: a button pointed at, with the change request for the teacher](docs/capturas/navegador.webp)

The screenshots always show the current state: every PR that changes something visible replaces them in `docs/capturas/`, without keeping old versions.

## Getting started

You need Node.js 24 LTS (`nvm use` picks it up from `.nvmrc`).

```bash
npm ci
npm run app
```

You also need the [Codex](https://github.com/openai/codex) and [Claude Code](https://docs.anthropic.com/claude-code) CLIs installed and signed in. The app starts with an empty classroom: pick the project in the sidebar, hire its teacher and tell them what you want to build.

`npm run dev` opens only the interface in the browser. Without the desktop app there is no CLI to launch, so it just explains how to open the app.

## How work is distributed

Two independent tasks run **in parallel**; a task that depends on another stays **blocked** and wakes nobody until you approve the first one; an **idea** waits in the idea chest until you activate it; and a **scheduled** task moves to the blackboard at its time or when the task it waits for finishes. When a student delivers, the task moves to **In review** and waits for your approval.

An **automation** repeats a task on a schedule. You set it up with the teacher ("every Monday at nine, list the TODOs"): the card gets a 5-field cron expression in your local time, and each run puts a fresh task on the blackboard. A run is skipped while the previous task is still open, runs missed while the app was closed collapse into one, and an automation can fire at most once an hour. Automations live under **Scheduled**, where you can pause, resume, run now or delete them (their tasks stay).

Task states: idea, scheduled, ready, in progress, blocked, in review and done.

## Project structure

```
src/
  core/            ← the engine, no React. All the logic lives here.
    types.ts       ← types and Zod schemas (they validate all input)
    engine.ts      ← task distribution: who takes what and why something waits
    classroom.ts   ← the empty classroom the app starts with
    teacherBrain.ts ← the teacher: their brief, their task cards and what gets validated
    localCommands.ts ← what the chat answers with plain code, spending no tokens
    live.ts        ← what students report and the brief they receive
    legacy.ts      ← cleans up classrooms saved back when there was a demo mode
    fixtures/      ← test data (never reaches the app)
    *.test.ts      ← engine and teacher tests (Vitest)
  useClassroom.ts  ← connects the engine to React, drives the clock and saves the chat
  useRealAgents.ts ← launches each student's CLI and collects what it reports
  ui/              ← components and styles (CSS Modules)
electron/
  main.ts          ← main process: window, IPC and SQLite
  agents/          ← the students: Codex and Claude Code CLIs, git and worktrees
e2e/               ← browser tests (Playwright)
  fixtures/bridge.ts ← a fake desktop bridge, for tests only
```

**Fake students only exist in tests**, so the suite runs without spending tokens: the `electron/agents/` tests use fake CLIs (`electron/agents/fixtures/`), the engine tests use a test classroom (`src/core/fixtures/`) and the browser tests inject the bridge from `e2e/fixtures/bridge.ts` before loading the page. None of them can be enabled from the app.

The engine is a pure function `reducer(state, action) → new state`. **Tasks are distributed by this code, not by a model**, so waiting costs no calls and no tokens. The rules, in descending priority, then creation time and task number:

1. If it depends on a task that isn't done → blocked.
2. If another running task uses the same area of the project → blocked (tasks in the same area run in sequence).
3. If it has an assigned student who is free → that student takes it. Otherwise, the first free student of its AI takes it, in desk order.

## Desktop app

`npm run app` opens Chalkteacher as a Mac app (Electron). The classroom is saved in SQLite, in the app's data folder, and restored on reopen. `npm run package` puts the built app in `out/`.

**Icon.** The app icon lives in `branding/` (`Chalkteacher.icns` for the bundle). In the Dock, Chalkteacher shows the awake icon (`icono.png`) while the teacher is thinking or any task is running, and the sleeping one (`icono-dormido.png`) when everything is idle or only waiting for your permission (`electron/dock.ts`).

Window security measures: sandbox, context isolation and no Node; the interface is served over `app://aula`, not `file://`; no new windows are opened and no external navigation is allowed; no permissions are granted; IPC uses a closed list of channels (classroom, repository, CLI and real students) that only the app's own interface can call and that validate everything with Zod; and Electron fuses disable `RunAsNode`, `NODE_OPTIONS` and the inspector, and require loading the app from its `asar` with integrity checks.

## The students

Students do their tasks with the official CLI of their AI, on your computer and with the session you already have signed in to that CLI (your subscription). The app never reads, stores or touches credentials: it only launches the program, just as you would in a terminal.

| AI     | How it is launched                                                                                                                          | What it can do without asking                                                             |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Codex  | `codex exec --json --sandbox workspace-write -c model_reasoning_effort=… -c model=… -`                                                      | Write inside the task folder. No network. Anything else fails or is requested at the end. |
| Claude | `claude -p --output-format stream-json --verbose --permission-mode acceptEdits --permission-prompts none --effort … --model … --settings …` | Edit files, run the tests (`npm test`, `npm run`) and look at git. No commits, no pushes. |

**Model and effort by level.** The teacher only picks each task's level (low, medium or high). A table in School settings maps every level, for each AI, to a model and an effort; leave the model empty to use the one your CLI is configured with (the default, so out of the box only the effort changes). The mapping is plain code, no model is asked. The task card shows the level, model and effort before you add it, and a task that has already started keeps what it was launched with, even after a permission, "Request changes" or "Resume", if you edit the table in the meantime.

**Language.** The interface comes in Spanish and English, picked in School settings and remembered on this computer. Interface strings live in `src/i18n/` (`es.ts` and `en.ts`, grouped by component); the `Strings` type makes TypeScript flag any text a translation is missing. Changing it reloads the window, so it is locked while students are working. The app's own teacher messages (greeting, task added…) and the animal names (Teacher Owl, Capybara…) follow the language; the classroom stores each animal's id, so switching never renames anyone for good; what the teacher and students write with their model is still in Spanish.

How a task works:

1. Pick the repository with **Choose project…** in the sidebar.
2. When the teacher hands out a task, the app creates a **worktree** (a copy of the repository in another folder, inside the app's data) on the task's branch. Your working copy is never touched and two students never step on each other.
3. The brief goes through standard input, never as an argument, and the CLI is launched without a shell. Its output is shown live in its session.
4. When it finishes, the app collects the actual changes (`git diff`) and the tokens reported by the CLI. The task moves to **Review**, where you see the summary, the files with `+/−`, a paginated diff with a warning for truncated output, and reported token usage.
5. **Approve and commit** commits on the task's branch and removes its folder. The branch stays so you can merge it yourself.
6. **Request changes** sends the task back to the same student: they keep working in the same folder and the same CLI session (`--resume` / `exec resume`) with your feedback. If they are busy, the task waits until they are free. **Discard** moves an idea or delivery to **Trash**. Restore from the sidebar after a restart, or explicitly delete the retained files, branch and checkpoints. Until then they use disk space. Restoring leaves the task idle.
7. In **Show changes**, click a line number to leave a comment on that line. Comments are listed under **Request changes** and go to the student as a short list (file, line, the line's text and your comment); with comments, the extra text is optional.
8. Every delivery with changes is a **checkpoint**: a snapshot of the task folder. With two or more, Review lists them and **Go back here** puts the folder back as it was at that one. Nothing is lost: if the current state isn't saved yet (for example, you edited a file by hand), it becomes another checkpoint first. If you then request changes, the student is told their folder was rolled back. See `docs/adr/0004`.

### Notifications in the teacher's chat

Pending permissions, deliveries to review, failures and denied permissions also show up in the teacher's chat as small cards (`src/core/notices.ts`, `src/ui/NoticeCard.tsx`). The app renders them from the classroom state: the model never sees them and they cost no tokens. Permission cards have the same buttons as **Review** (Approve, Deny and Other instruction). Once answered, each notification collapses into a single line; notifications that arrive back to back, with no conversation in between, are grouped into the same card. From any other view, the teacher's portrait shows how many notifications are waiting.

The teacher only receives a short summary of each task (about 200 words, with the files and a trimmed student report) when you ask about it or have to decide ("how's it going?", "what do you think of T3?"). Never the student's full log.

If a task fails (no session, no quota, stopped by hand or over 30 minutes), it goes back to ideas with the reason and can be retried. If you close the app with a real task running, it goes back to ideas on reopen instead of relaunching on its own.

**Heads up:** without `--bare`, Claude Code loads any hooks and MCP servers the repository has. Only use Chalkteacher on your own repositories.

A classroom saved by a version with demo mode is cleaned up when opened (`src/core/legacy.ts`): simulated tasks and those from the sample classroom are removed, and your own tasks that hadn't started yet go to the idea chest, so no CLI starts without you activating it.

### Permissions and blacklist

The app decides with fixed rules (`src/core/blacklist.ts`), not the model. There are three possible answers:

- **Always forbidden** (approval isn't even offered): `sudo`, `git push`/`commit`/`reset --hard`/switching or deleting branches, publishing packages, global installs, deleting, moving or writing outside its folder, touching `.zshrc` or other personal files, secrets (`.env`, `~/.ssh`, keys, the keychain, the AI CLIs' sessions), the inside of `.git` and the hooks that run on commit (`.husky`), connecting to other machines, changing Mac settings and running downloaded code (`curl … | sh`). The check looks inside `&&`, `$(…)`, `bash -c "…"` and `package.json` scripts (`npm run deploy` can't hide a `git push`).
- **Ask**: installing anything, downloading from the internet, reading outside its folder, deleting whole folders, starting a server or leaving background processes (so they don't clash with your ports), changing a file another running task is already changing, and going over the task's token budget.
- **Allowed**: everything else, inside its folder.

The request states **what it wants to do in plain words** ("Install zod with npm"), **why** (in the student's words) and, below, the exact command. It shows up in the student's session, on its card on the blackboard and in the panel; **never in the teacher's chat**.

How it is enforced:

| AI     | How it is stopped                                                                                                                                                                                                                                                                                                                           |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude | Before every tool call, Claude Code calls the app's **guard** (`electron/agents/guard.ts`, a `PreToolUse` hook that only listens on 127.0.0.1 with a per-task key). Forbidden actions are denied; actions that need asking **wait for your answer live**, without stopping the student. If the guard doesn't answer, the action is blocked. |
| Codex  | Its sandbox (no network, writes only to its folder) plus a **watcher** that reads each command as it starts and kills the CLI on the spot if it is blacklisted. Codex can't be paused mid-turn: it asks with a `PERMISO` line at the end of its turn.                                                                                       |

- Whatever you approve at the end of a turn **is run by the app**, exactly that command and without a shell; then the student continues its session without network. Approving `npm ci` no longer opens the network for the whole turn.
- The watcher also runs behind Claude: if something forbidden shows up and the guard didn't deny it, it kills the CLI.
- The commit on approval uses `--no-verify`, so no hooks a student may have changed get run.
- **Working on Chalkteacher itself**: students change a copy in their own folder, not the app that is watching them. If a delivery touches the blacklist or the permissions, the review flags it in red.
- Budget per turn, excluding cache: 150k tokens ("low"), 500k ("normal") and 1.5M ("high"). With Claude it is enforced live; Codex only reports tokens at the end of each turn.

#### Levels and rules

On top of the blacklist (which always wins), each project has a **permission level**, in the Project tab (`src/core/policy.ts`):

| Level           | What it approves on its own                                                                                                             |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Strict          | Nothing: it asks about everything risky, even if you have rules.                                                                        |
| Smart (default) | Low-risk actions (installing what the project already requires: plain `npm ci`, `pnpm install`; `git fetch`) and what your rules cover. |
| Trusting        | Almost everything. It still asks before deleting folders, chained commands, changing another task's file and going over budget.         |

- **Suggested rules**: if you approve the same thing twice (for example, installing packages with npm, or reading in the same outside folder), Review shows "I suggest a rule" with **Create rule** or **Keep asking** (and it won't be suggested again). Rules are listed and removed in the Project tab.
- What a rule can cover: installing with a package manager (`instalar:npm`), an internet host (`red:github.com`), a git subcommand, a folder to read (and its subfolders; never `/` or your whole home folder) or an exact command (deleting, servers).
- A rule never covers a compound command (`&&`, `;`, pipes, `$(…)`, redirections, variables, `bash -c`), so nothing can sneak in after it. Stepping on another task and the budget can't be covered by rules.
- Anything approved automatically is logged in the history with the reason ("Smart level" or "your rule …").

### Ports, CLI updates and keeping the computer awake

- **Open ports.** The Project tab lists the ports that programs started by a student's CLI or by your terminal are listening on (a dev server, a test server), with who started each one. **Open** opens `http://localhost:<port>` in the app's browser (see below), **↗** in your own browser, and **Stop** stops that program. The app asks the system (`lsof` and `ps`, no model) every few seconds, only while the list is on screen, and attributes each port by walking up the process parents to a student's CLI or your shell; ports of other programs on your computer are not shown. A student's programs still stop when their turn ends.
- **Updating the CLIs.** School settings shows, next to each CLI's version, the latest one published on npm, and **Update to x.y.z** when there's a newer one. It updates the way it was installed: `claude update` for Claude Code, and for Codex `npm install --global @openai/codex@latest` with the npm of that same Node install, or `brew upgrade codex`. It refuses while students or the teacher are working.
- **Coffee button.** A coffee cup button at the right of the status bar keeps the Mac and its screen awake (Electron's `powerSaveBlocker`, `prevent-display-sleep`) until you click it again, so you can leave the computer and keep working from your phone. While it's on, the cup steams and reads **Awake**. It always starts off when the app opens.

### Built-in browser

The **Browser** button in the center header opens your project's page inside the app, next to the teacher's chat if you split the view (or **Open** on a port in the Project tab). It is for looking at what you are building and asking for changes on the spot:

1. Click **Point**, then click an element or drag over an area. The page doesn't receive that click, so pointing at a button doesn't press it. Escape cancels.
2. A card shows a screenshot of what you pointed at and a short CSS selector for it. Type what should change and click **Ask the teacher**.
3. The teacher gets your words as you wrote them, plus where it is: the address, the selector, its visible text and its HTML, trimmed. With that, it finds the code with a search and drafts the task card as usual. Your words travel verbatim to the student's brief.

What it is and isn't:

- **Only addresses on your computer** (`localhost`, `127.0.0.1`, `*.localhost`). Anything else, typed, linked or reached through a redirect, is blocked at the request; **↗** opens the current page in your own browser.
- The page lives in its own view (Electron's `WebContentsView`), sandboxed, with no preload and no Node, in an in-memory session that shares nothing with the app: no cookies on disk, no permissions (camera, microphone…), no downloads and no new windows. It can't reach the app's bridge.
- The pointer runs in an **isolated world**: it shares the DOM with the page but not its JavaScript, so the page can't see or change what you selected. Its overlay lives in a closed shadow root, so the page's styles can't distort it.
- The teacher receives **text, not the image**: an image costs far more tokens, and the selector and HTML are enough to find the code. The screenshot is only for you, to check you pointed at the right thing; it isn't saved.
- Typing `5173` or `:3000/settings` in the address bar is enough.

### Voice dictation

The mic button next to **Send** dictates into any chat box (the teacher's or a student's). Pick the engine in School settings › Dictation:

- **Local Whisper** (recommended). Click the mic, talk, click again: the app records and [whisper.cpp](https://github.com/ggml-org/whisper.cpp) transcribes on your Mac, then the text goes where your cursor was. Escape discards the recording. Nothing leaves the computer, it spends no tokens and the recording is deleted as soon as there is text. Setup, once, from Settings: **Install with Homebrew** (`brew install whisper-cpp`) and **Download** a model (`large-v3-turbo-q5_0`, 547 MiB, checked against its SHA-1). See `docs/adr/0005`.
- **Mac dictation**: the macOS one, as if you pressed Fn twice. Used until Whisper is ready.

### Trying it on your Mac

```bash
npm ci
codex --version && claude --version   # both installed and signed in
mkdir -p ~/tmp/classroom-test && cd ~/tmp/classroom-test && git init && echo "export const greeting = 'hi';" > greeting.ts && git add -A && git commit -m init
cd - && npm run app
```

Choose `~/tmp/classroom-test` as the repository, hire the teacher and ask for a task for Codex, for example "make greeting.ts say hello, Osel". To try Claude Code, ask for another one for Claude.

## The teacher

In the desktop app you are **the school principal** and **each project has its own teacher**. When you pick a project without a teacher, you hire one: you choose their animal (all drawn in chalk; never one of the students'), the AI they think with (Claude Code or Codex), the model from that AI's list and the effort level. The default suggestion is Claude with Opus and medium effort, because the teacher plans while the students execute with cheaper models. Their animal, AI, model and effort can be changed from the **settings wheel** on their card in the sidebar (only free animals are offered: neither students' nor other projects' teachers'; changing the animal restarts the chat and keeps the memory). Without a teacher, the card becomes a "Teacher wanted" poster.

The project sits on the same card, under a divider. **Transferring the teacher** (on hover: "Change project") moves them to another folder, but only if there are no running tasks or tasks waiting for review (if there are, it lists them). The blackboard and memory of the project they leave are saved and come back when you return; in the new project its memory is loaded and the chat starts fresh. If the new project already has a teacher, you meet that one instead.

The model list comes from what the CLIs already know: for Codex, `~/.codex/models_cache.json` (the ones its picker shows); for Claude Code, its aliases (`opus`, `sonnet`, `haiku`) plus any extra ones for your account in `~/.claude.json`. Only names are read, never credentials.

**Terminal.** The project panel on the right has a "Terminal" tab, so you see it next to the teacher's chat. It is a real shell on your Mac (node-pty and xterm.js) opened in your repository, to start servers, run tests or use git without leaving the app. You type in it, never the model. It stays open while you look at something else and shows what it had when you come back. It works on your real code, not a copy. Students have no terminal: their CLI runs without a screen and reports each step as structured data (tools, files, tokens, permissions), which is what draws their chat, cards and usage. See `docs/adr/0003`.

**Decision gates.** A task card can ask the student to propose a plan before touching anything. The teacher turns it on when there is an approach to choose or the change is delicate, and you can switch it on or off on the card ("Propose a plan before touching anything"). The student explores, writes the plan and stops; the plan reaches the teacher's chat as a card with "Go ahead", "Change the plan…" and "Stop". "Go ahead" continues the same session to carry it out, "Change the plan…" sends your notes and the student proposes again, "Stop" ends the task without changes. No permission level or rule passes a gate on its own.

**Classrooms per project.** Up to 3 teachers, each in their own project's classroom. The sidebar lists the other classrooms under the current one, and one click takes you there (its blackboard, tasks and latest conversation come back as you left them). "+ Another teacher" first hires the new teacher (animal, AI, model and effort) and then asks for the folder of the project they will teach, which gets its own classroom; if that project already had a teacher, you keep that one. You can't leave a classroom while a student is working in it, because what they report would reach the wrong classroom; tasks waiting for review stay with their classroom. In the teacher's settings, "Send the classroom on vacation" keeps it paused, even when you open it again, until you bring it back; "Retire the teacher…" deletes the teacher, what they remember about the project, its blackboard, tasks and conversations, after a system dialog that only your click can accept (neither the teacher nor the window can confirm it). Your general memories and your code are untouched. Changing the teacher's AI warns that the current conversation won't carry over.

**Teacher memory.** Two small layers, size-capped because they are paid for in every session: how you work (shared across all projects, 1,500 characters) and what the teacher knows about this project (2,500). The app stores them in SQLite, not the AI: switching AI or model doesn't lose them. They go in as a fixed snapshot at the start of each conversation (so the prompt cache stays valid). The teacher only writes down what you ask them to remember or make clear; if it doesn't fit, they say so and delete nothing. You can reorder them by hand in the same settings. Students don't receive it.

**Conversation history.** Each conversation with the teacher is saved with its project (the last 30), and the app picks up the latest one when you reopen it. "New conversation" starts a fresh one, and "Past conversations" lists the earlier ones to reread them, read-only: the teacher doesn't continue them, because what it carries from one conversation to the next is its memory. Student notice cards are not saved; they belong to the class history.

**Slash commands.** Typing `/` in the teacher's chat opens a list of commands, filtered as you type (arrows to move, Tab to complete, Enter to run, Esc to close). They are the ones of the CLI the teacher thinks with, under the same names: with Claude Code `/clear`, `/compact [focus]`, `/context`, `/model [model]`, `/effort [low|medium|high]`, `/resume`, `/memory`, `/skills`, `/status`, `/usage` and `/help`; with Codex `/new` (or `/clear`), `/compact`, `/model [model] [effort]`, `/resume`, `/memories`, `/skills`, `/status`, `/usage` and `/help`. The app handles them, because the teacher runs without a screen (`claude -p`, `codex exec`) where CLI commands don't exist: none reaches the model or costs tokens. `/clear` starts a new conversation and keeps the previous one in the history, `/compact` makes the next question start a new session from a summary, `/model` and `/effort` change what the teacher thinks with (the conversation and memory stay). Commands that touch the account, the terminal or the repository (`/login`, `/diff`, `/init`…) are left out.

With a repository selected, the teacher reads it and drafts each task card with you (what to do, files or area, limits, effort, definition of done and who does it). Each card has a destination: the **blackboard** (starts as soon as someone is free), the **idea chest** or **scheduled** for a date and time. The teacher asks you or suggests one, and the card is only saved when you click its button ("Put it on the blackboard", "Save to the idea chest" or "Schedule…") or say "yes".

| AI     | How it is launched                                                                                                                                               |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude | `claude -p --model … --effort … --tools Read,Glob,Grep --permission-mode dontAsk --strict-mcp-config --disable-slash-commands --system-prompt … --json-schema …` |
| Codex  | `codex exec --sandbox read-only -m … -c model_reasoning_effort=… --output-schema … -`                                                                            |

- **Read-only while chatting**: it doesn't edit, doesn't run commands with side effects and doesn't load MCP. It never needs to ask for permission, so the chat doesn't fill up with prompts.
- **Does the small things itself**: when a task isn't worth handing to a student (the teacher already knows where it goes and it would take minutes), the teacher says "I'll do it myself" and the app puts the task on the blackboard straight away, with no card to confirm, assigned to the teacher. It runs like a student's: its own worktree and branch, the same blacklist, guard and permission level, and its delivery waits in **Review** for you to approve, request changes or discard. It uses the teacher's AI, model and effort (not the levels table), takes no desk and does one task at a time. The teacher never asks you to make a change by hand. While it runs, the teacher's sidebar card shows "Working" with a dot and the phase, like a student's, and goes back to the usual summary when it ends. "Their work", next to "Chat" in the teacher's header, shows that session live and read-only (tools, files, messages, phase and permission cards); the chat stays the default view and keeps what you were typing.
- **Token savings**: "how's it going?", "approve T1", "activate T4" and "which files do they touch?" are answered by code, with no model. Each task card keeps the same CLI session (`--resume`), so it doesn't reread the repository on every message. Confirmation is done by the app, not the model. Every reply shows the model and the tokens spent.
- **Validated**: it replies in JSON with a fixed schema; the app validates it with Zod and the engine validates the task again before adding it.

## Commands

| Command            | What it does                                                        |
| ------------------ | ------------------------------------------------------------------- |
| `npm run dev`      | Interface only, in the browser (explains how to open the app)       |
| `npm test`         | Engine and main process tests, spending no tokens                   |
| `npm run test:e2e` | Browser tests with the fake bridge, spending no tokens              |
| `npm run app`      | Opens the desktop app                                               |
| `npm run test:app` | Builds the app and tests SQLite persistence across close and reopen |
| `npm run check`    | Types, lint, formatting and tests, same as CI                       |

## Security

- Strict TypeScript and Zod validation of everything that enters the engine.
- No raw HTML (`dangerouslySetInnerHTML` is banned by ESLint).
- The production build ships a CSP that blocks loading anything external or connecting anywhere.
- The dev server only listens on `127.0.0.1`.
- Exact dependency versions, `npm audit` in CI, Dependabot and GitHub Actions pinned by commit.

## Desktop workflow

- Use Cmd or Ctrl with K for commands, P for files, Shift+F for history, B for focus mode, J for Terminal and 1/2/3 for chat, Blackboard and Review. Change bindings, theme, scale and motion in settings.
- Open **Inbox** to see permissions, deliveries and other pending items across classrooms. Desktop alerts are opt-in. The quiet window is optional too: it uses the local clock, starts at 22:00–08:00 when you turn it on and never mutes the teacher chat. Use **Disable animations** to keep students still. The app also follows the system motion preference.
- Write ideas in the Idea chest by hand, from a template, or by asking the teacher. Ideas have no AI yet: you pick it when you send one to the blackboard or schedule it. Only the title and description are required on screen. Expand advanced options, template management or scheduling as needed. Set priority and dependencies on the Blackboard. Shared paths have an origin selector. Check the task and branch before editing. A shared path alone does not establish a Git conflict.
- Open **Full review** on a delivery. Escape returns to the previous view. Deliveries of 500 or more files use pages of 100 paths from Git snapshots. Compare checkpoints, mark files reviewed and attach comments to lines. Split mode pairs removed and added lines on wide displays. The embedded browser screenshot illustrates the controls using the test bridge.
- Approval leaves a local task branch. In the approved task controls, inspect the base and commit before merging. Merging, publishing, opening a draft PR, checking CI and deleting an integrated branch are separate actions, each enabled after the one it depends on and confirmed in a dialog that says what will happen. Your Git hooks run as usual, unless the delivery changes them. GitHub operations expect a GitHub origin and PR operations require an authenticated gh CLI. Resolve uncertain integration manually.
- Daily and weekly usage in settings uses dated turns. Switch between the current project, saved classrooms and the combined view. The budget applies to the current project. A question mark indicates missing cost data. Budgets warn without pausing work. Provider quotas remain separate. See [ADR 0006](docs/adr/0006-deliveries.md).
- Navigation, comparisons and usage calculations are local. Sending selected text or detailed acceptance criteria adds input. A scheduled task can run unattended. Requesting an optional second opinion starts another model after confirmation and sends review material including up to 24,000 characters of diff.

## Roadmap

Done in this order. When an item is finished, it is struck through (~~like this~~) along with the PR that closed it, so what's left is visible at a glance.

Already done before this list: classroom mockup with fake agents, SQLite persistence, real Codex and Claude Code students with worktrees, diffs and token usage, a real teacher that reads the repository and drafts task cards with you, and files in the center view with diff and split view.

### Done

- ~~**Permissions.** A blacklist nothing can bypass, permission before installing with approve or deny outside the teacher's chat, Strict, Smart and Trusting levels, and rules suggested from what you approve.~~ PRs 9 to 12. Only testing with the real CLIs on the Mac remains.
- ~~**Student notifications in the teacher's chat, as cards.** Rendered by the app without going through the model, collapsed once answered and grouped. The teacher only reads a short summary per task. "Request changes" sends the task back to the same student with their folder and session. See ADR 0006 for the current retention policy.~~ PR 13.
- ~~**No student ever loses work.** Stopping or discarding a task also stops everything the CLI started (servers, tests); a task that depends on another starts from that task's approved work, not from `HEAD`; the CLI session id is saved as soon as it starts and, if the app closes midway, it offers "Resume" in the same folder on return; and it warns before quitting if students are working or waiting for permission.~~ PR 15. Testing with the real CLIs on the Mac remains.
- ~~**Usage and limits per AI.** Always visible: each AI's 5-hour limit usage in the bottom bar, and the weekly one on click, with reset time and warnings at 80% and 95%. The data comes from what each CLI already stores on your computer (Claude Code's `rate_limit_event` and the `token_count` in Codex sessions); with no data it says "no data" and never makes up a number. Reading usage never calls a model. Total student usage moves to School settings, and each student shows cost and tokens live.~~ PR 16.
- ~~**Proportional delegation, so no tokens are wasted**, built on ODD rules. The teacher doesn't delegate small, well-understood changes (it gives you the exact change) and only splits a task for a reason, never because of size; the student's brief quotes what you told the teacher verbatim, without summarizing; long tasks (high effort or long requirements) get a notes file in their folder (`.chalkteacher/T<n>.md`, kept out of the diff and the branch) so they can be resumed; and if the app can tell how tests are run, the student starts with the test.~~ PR 17.
- ~~**Clearer deliveries.** The "another student has this file" marker lasts until you approve or discard their task, not just while they work (in the project panel and in the warning to any student about to touch it, even after restarting the app); in Review, a line with the tests the student actually ran in their terminal and how the last run went (or that they ran none); and each student's phase (exploring, implementing, verifying), inferred from their tools without spending tokens.~~ PR 18.
- ~~**Demo mode removed.** The app always starts for real, with an empty classroom: no simulated teacher or students, no Simulated/Real switch, no Reset button and no "Add another AI" (it created fake students). Fake students now live only in tests, and classrooms saved with the demo are cleaned up when opened.~~ Branch `chore/quitar-modo-demo`.
- ~~**Model and effort by level.** The teacher only picks the task level (low, medium or high) and a table you edit in School settings maps it, for each AI, to a model and an effort. The app does the mapping, spending no tokens; the task card shows level, model and effort before it is added, and a started task keeps what it was launched with. Per-task token limits stay for now.~~ PR 24.
- ~~**Groundwork for languages (i18n), and English.** Every interface text in a Spanish strings file and its English translation, with a language picker in School settings. The README screenshots are in English.~~ PR 29.
- ~~**A window that never freezes.** Measured with 5 students at once: events are now numbered and applied in batches every 50 ms (60 fps where it used to drop frames). If the window reloads, it asks for the state of running tasks and catches up without duplicating anything, and those tasks are no longer marked as cut off. See `docs/adr/0002`.~~ PR 30.

### Up next, in order

1. ~~**Session history and editable memory** with a size cap.~~ PR 32.
2. ~~**Classrooms per project.** Up to 3 teachers in the sidebar. "On vacation" pauses the project; "retire" removes the teacher along with everything of theirs, always with a confirmation only your click can give. Two-layer teacher memory, and a warning when changing their AI.~~ PR 33.
3. ~~**Chat or terminal per agent.** Decision gates.~~ PRs 34 and 35 (the terminal is the teacher's, in the project panel).
4. ~~**Checkpoints to undo.** Line comments on diffs that travel with "Request changes" to the same student, as a short list.~~ PR 38.
5. ~~**See ports, update the AI CLIs and keep the computer awake.**~~ PR 39.
6. ~~**Automations and cron.**~~ PR 40.
7. ~~**Built-in browser with area selection.**~~ PR 41.
8. ~~**Progressively loaded skills**, teacher context compression, personality in Settings, voice dictation, greeting the "principal" on launch and connecting a GitHub repository.~~ PR 42.
9. ~~**Built-in dictation with local Whisper**, so the mic doesn't depend on macOS dictation.~~ PR 46.
10. ~~**Slash commands in the teacher's chat** (`/clear`, `/model`, `/compact`…), the ones of the teacher's CLI, with a list as you type.~~ PR 47.

Later on: computer use, hibernating idle students, scripts that chain tools, extended GitHub synchronization, a mobile app (first push notifications via ntfy, then a private web app with Blackboard and Review behind Tailscale), remote execution, plugins and multiple keys per provider.

Meanwhile: record important architecture decisions as short notes in `docs/adr/`.

Ruled out: moving to Rust, panels the agent draws on its own, letting a model distribute tasks, and permissionless YOLO-style modes.

## License

© 2026 Osel (OselkoNico). All rights reserved. The code is published so it can be viewed, but copying, modifying or distributing it without permission is not allowed.
