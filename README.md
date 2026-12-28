# Chalkteacher

[Español](README.es.md) · **English**

A Mac desktop app that runs Claude Code and Codex as if they were a class: a **teacher** plans the work with you, the **students** do it in parallel, and nothing reaches your code until you approve it.

https://github.com/user-attachments/assets/abb01a61-755c-46df-8e3c-97c52e261ea1

## Features

**Plan**

- **A teacher for each project.** They read the repository and prepare each task with you in a chat. You choose their AI, model, effort and personality, and you can edit what they remember.
- **Blackboard.** Who is doing what, with priorities and dependencies. Tasks that touch the same area take turns.
- **Idea chest, scheduled tasks and automations.** For later, for a set time or for every Monday at nine.
- **Up to three classrooms**, each with its own project, and one inbox with everything waiting for you.

**Work**

- **Students in parallel.** Each one uses their AI's official CLI, with your own subscription, in a separate copy of the repository and on their own branch. You can watch them live.
- **Permissions.** Dangerous commands are blocked, and risky ones ask you first. Students also run their commands in a sandbox, with no internet and no writing outside their folder. Three levels: Strict, Smart and Trusting.
- **Plan first.** On delicate tasks, the student proposes a plan and waits for your answer.
- **Model and effort by level**, so that small tasks don't use the most expensive model.

**Review**

- **Full review.** The diff, the tests that were really run, comments on lines and an optional second opinion from the other AI.
- **Checkpoints.** Go back to an earlier delivery without losing the current one.
- **Git step by step.** Merge, publish, open a draft PR and check CI, each with its own confirmation.

**And also**

- **Built-in browser.** Open your app on localhost, point at something and ask for the change.
- **File editor, terminal and open ports**, without leaving the app.
- **Voice dictation** with local Whisper: the audio doesn't leave your computer.
- **Usage.** The 5-hour and weekly limits of each AI, and the tokens of each task. At 95 % of a limit, that AI's new tasks wait until it resets, unless you start them.
- **Interface in English and Spanish**, light and dark themes, and shortcuts you can change (`⌘K`, or `Ctrl+K` on Linux, finds everything).

## Install

You need a Mac or Linux, Node.js 24 LTS (`nvm use` picks it up from `.nvmrc`) and the [Codex](https://github.com/openai/codex) and [Claude Code](https://docs.anthropic.com/claude-code) CLIs, installed and signed in. If one is signed out, the app tells you, shows the command to sign in and keeps that AI's new tasks waiting until you do.

On Linux, Claude students also need `bubblewrap` and `socat` for their sandbox (`sudo apt install bubblewrap socat` on Debian and Ubuntu). If they are missing, or the system blocks them, the app tells you and says how to fix it.

To run it from the code:

```bash
npm ci
npm run app
```

### Installing the app

To use Chalkteacher as a normal app instead of running it from the code, build its installer on your computer:

```bash
npm ci
npm run dist
```

#### On a Mac

This leaves `out/make/Chalkteacher-<version>-<arch>.dmg` (`arm64` on Apple silicon). Open it and drag Chalkteacher onto Applications.

The app is not signed with an Apple Developer certificate yet, so macOS blocks it the first time you open it. To allow it once:

- **macOS 15 Sequoia or later:** open Chalkteacher, close the warning, then go to **System Settings > Privacy & Security** and click **Open Anyway** next to the Chalkteacher message.
- **macOS 14 or earlier:** right-click (or Control-click) Chalkteacher in Applications, choose **Open** and confirm.

#### On Linux

On Debian, Ubuntu and their relatives, this leaves `out/make/chalkteacher_<version>_<arch>.deb`. Install it with `sudo apt install ./out/make/chalkteacher_<version>_<arch>.deb` and open Chalkteacher from your applications menu. There is no package for other distributions yet: run the app from the code.

#### Your data

The installed app keeps its data in `~/Library/Application Support/Chalkteacher` (`~/.config/Chalkteacher` on Linux). `npm run app` uses a separate folder (`chalkteacher-orchestrator`, next to it), so trying out changes never touches the classrooms of the app you actually use. Both can be open at the same time.

## Use

1. **Choose your project** in the sidebar, a folder or a repository from GitHub, and hire its teacher.
2. **Tell the teacher what you want.** They prepare a task card with what to do and when it counts as done.
3. **Put it on the blackboard.** A free student picks it up. If they need permission, you get a notice.
4. **Review the delivery.** Approve it, request changes or discard it.
5. **Merge it when you like.** Until then, it stays on its own branch.

> Only use Chalkteacher on repositories you trust: Claude students load the hooks and MCP servers that a repository brings with it, and those run outside the sandbox. The app tells you before opening such a project.

## Screenshots

![The classroom: the teacher's chat, the students on the left and a delivery to review on the right](docs/capturas/aula.webp)

| The blackboard                                                    | School settings                                                                     |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| ![The blackboard, one section per AI](docs/capturas/pizarra.webp) | ![School settings: name, language, appearance and more](docs/capturas/ajustes.webp) |

| Reviewing a delivery                                                     | The built-in browser                                                                                                     |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| ![Full review of a delivery, with its diff](docs/capturas/revision.webp) | ![The browser next to the chat, with a button pointed at and the change request](docs/capturas/navegador-integrado.webp) |

_The screenshots use made-up data. The interface comes in English and Spanish._

## Privacy

Classrooms, conversations and preferences are saved on your computer. The app never reads or stores your credentials: it launches the official CLIs, which send what they read to their provider, just as they do in a terminal.

## Development

Electron, React, TypeScript, Vite and SQLite. The engine that hands out the tasks is plain code, so it spends no tokens. The architecture decisions are in [`docs/adr/`](docs/adr).

| Command               | What it does                                                             |
| --------------------- | ------------------------------------------------------------------------ |
| `npm run dev`         | Interface only, in the browser (without agents)                          |
| `npm run check`       | Types, lint, formatting and unit tests                                   |
| `npm run test:e2e`    | Interface tests                                                          |
| `npm run test:app`    | Packages the app and tests it                                            |
| `npm run test:claude` | Tests the sandbox with your installed Claude Code (no tokens)            |
| `npm run test:codex`  | Tests students with your installed Codex CLI and its sandbox (no tokens) |

The tests use fake agents, so they spend no tokens either.

## Later on

What is planned, in no particular order:

- **More AIs.** Open Chalkteacher to other agents with a CLI, such as OpenCode or Gemini CLI, on top of a shared adapter base, so that adding one means writing only its adapter.
- **Windows support.** Today the app runs on Mac and Linux.
- **Mobile app.** First, push notifications through ntfy. Then, a private web app with the Blackboard and Review, behind Tailscale.
- **Computer use.** Let agents work with other apps on the computer.
- **Remote execution.** Run the students on another machine.
- **Extended GitHub synchronization.**
- **Plugins.**
- **Several keys per provider.**
- **Hibernating idle students.**
- **Scripts that chain tools.**

## License

Chalkteacher is free and open source under the [MIT License](LICENSE).

Copyright © 2026 Osel Francisco Nicolás Benitez.

Third-party components keep their own licenses. Their notices ship inside the app, in **Settings > About > Third-party licenses** (generated from the production dependencies with `npm run licenses`, plus Electron's and Chromium's own notices).
