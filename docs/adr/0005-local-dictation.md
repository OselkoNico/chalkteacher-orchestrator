# 0005 · Dictation with local Whisper

Date: 16 Dec 2026

## Decision

The mic button records inside the app and transcribes on the Mac with [whisper.cpp](https://github.com/ggml-org/whisper.cpp), installed with Homebrew (`brew install whisper-cpp`, which provides `whisper-cli`). macOS dictation stays as a fallback and as an option in School settings.

- **Recording** happens in the window: `getUserMedia` + `MediaRecorder`, then the audio is decoded and resampled to 16 kHz mono with an `OfflineAudioContext` and encoded as a WAV (`src/recorder.ts`, `src/core/dictation.ts`). It only lives in memory.
- **Transcribing** happens in the main process (`electron/whisper.ts`): the WAV is written to a temporary folder, `whisper-cli -nt -np -sns` is run with the chosen model and language, and the folder is deleted right after.
- **The model** is downloaded once from `huggingface.co/ggerganov/whisper.cpp` into the app's data folder, written to a `.part` file and only renamed after its SHA-1 matches the one whisper.cpp publishes. Default: `large-v3-turbo-q5_0` (547 MiB).
- **Permissions:** the window may only ask for the microphone (audio only, never the camera), and only from the app's own page; the built-in browser still gets nothing. On macOS, `systemPreferences.askForMediaAccess('microphone')` shows the system prompt the first time.

## Why

- Web Speech doesn't work in Electron, and macOS dictation can't be controlled from the app.
- whisper.cpp is the engine most Mac dictation apps use: fast with Metal on Apple Silicon and accurate in Spanish and English. Running it as a CLI, like the AI CLIs, adds no npm dependency and no native module to rebuild for Electron.
- Rejected: `@fugood/whisper.node` (a 9 MB native module, only a release candidate at the time) and transformers.js (pulls in `sharp`, `onnxruntime-node` and a dev build of `onnxruntime-web`).
- Transcription takes a WAV, not a live stream, so a future mobile web app can send its own recording to the Mac and reuse the same path.

## Consequences

- Whisper needs a one-time setup: install whisper.cpp (a button in Settings runs `brew install whisper-cpp`) and download a model. Until both are done, the mic uses macOS dictation.
- Transcription happens after you stop recording, not word by word.
- A packaged app declares `NSMicrophoneUsageDescription` (in `forge.config.ts`).
