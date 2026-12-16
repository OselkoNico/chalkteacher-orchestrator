import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  cleanTranscript,
  DictationSettingsSchema,
  DEFAULT_DICTATION,
  effectiveEngine,
  isWav,
  MAX_WAV_BYTES,
  modelUrl,
  WHISPER_MODELS,
  whisperArgs,
  whisperModel,
  type DictationSettings,
  type DictationStatus,
  type DownloadProgress,
  type TranscribeResult,
  type WhisperModelId,
} from '../src/core/dictation';
import { canDictate } from './dictation';

/**
 * Whisper local: whisper.cpp (`whisper-cli`, de Homebrew) y un modelo que se
 * baja una vez a la carpeta de la app. La app graba, pero quien transcribe es
 * whisper-cli en tu Mac: el audio no sale del ordenador.
 */

const run = promisify(execFile);

/** Dónde lo instala Homebrew, por si el PATH de la app no lo tiene. */
const KNOWN_PATHS = ['/opt/homebrew/bin', '/usr/local/bin'];

async function which(command: string): Promise<string | null> {
  try {
    const { stdout } = await run('which', [command], { timeout: 5000 });
    const found = stdout.trim();
    if (found) return found;
  } catch {
    // No está en el PATH: se mira en las carpetas de Homebrew.
  }
  return KNOWN_PATHS.map((dir) => join(dir, command)).find((path) => existsSync(path)) ?? null;
}

/**
 * Baja `url` a `dest` comprobando su SHA-1. Se escribe primero en un .part y
 * solo se renombra si la huella coincide: un archivo a medias o alterado nunca
 * queda como modelo.
 */
export async function downloadVerified(
  url: string,
  dest: string,
  sha1: string,
  onProgress: (received: number, total: number | null) => void,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const part = `${dest}.part`;
  const response = await fetchImpl(url, { signal: signal ?? null, redirect: 'follow' });
  if (!response.ok || !response.body) {
    throw new Error(`No se pudo bajar el modelo (HTTP ${response.status}).`);
  }
  const length = Number(response.headers.get('content-length'));
  const total = Number.isFinite(length) && length > 0 ? length : null;
  const hash = createHash('sha1');
  const out = createWriteStream(part);
  let received = 0;
  let lastReport = 0;
  try {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
      received += value.length;
      if (!out.write(value))
        await new Promise<void>((resolve) => out.once('drain', () => resolve()));
      // Como mucho un aviso cada ~1 MiB, para no inundar la ventana.
      if (received - lastReport >= 1 << 20) {
        lastReport = received;
        onProgress(received, total);
      }
    }
    await new Promise<void>((resolve, reject) =>
      out.end((error?: Error | null) => (error ? reject(error) : resolve())),
    );
  } catch (error) {
    out.destroy();
    await rm(part, { force: true });
    throw error;
  }
  onProgress(received, total);
  if (hash.digest('hex') !== sha1) {
    await rm(part, { force: true });
    throw new Error('El modelo bajado no coincide con su huella (SHA-1). Vuelve a intentarlo.');
  }
  await rename(part, dest);
}

interface Options {
  /** Carpeta de la app (userData) donde guardar los modelos. */
  dataDir: string;
  getSetting: (key: string) => string | null;
  setSetting: (key: string, value: string) => void;
  /** Avisa a la ventana de que ha cambiado algo (descarga, instalación…). */
  notify: (status: DictationStatus) => void;
}

const SETTINGS_KEY = 'dictado';

export function createWhisper({ dataDir, getSetting, setSetting, notify }: Options) {
  const modelsDir = join(dataDir, 'whisper');
  let downloading: DownloadProgress | null = null;
  let abort: AbortController | null = null;
  let installing = false;
  let error: string | null = null;

  function settings(): DictationSettings {
    const raw = getSetting(SETTINGS_KEY);
    if (!raw) return DEFAULT_DICTATION;
    try {
      return DictationSettingsSchema.parse(JSON.parse(raw));
    } catch {
      return DEFAULT_DICTATION;
    }
  }

  const modelPath = (id: WhisperModelId) => join(modelsDir, whisperModel(id).file);

  async function status(): Promise<DictationStatus> {
    const [whisperCli, brew] = await Promise.all([which('whisper-cli'), which('brew')]);
    const current = settings();
    const downloaded = WHISPER_MODELS.filter((model) => existsSync(modelPath(model.id))).map(
      (model) => model.id,
    );
    const base = { settings: current, whisperCli, downloaded, macAvailable: canDictate() };
    return {
      ...base,
      engine: effectiveEngine(base),
      brewAvailable: brew !== null,
      downloading,
      installing,
      error,
    };
  }

  async function changed(): Promise<void> {
    notify(await status());
  }

  return {
    status,

    async save(next: DictationSettings): Promise<DictationStatus> {
      setSetting(SETTINGS_KEY, JSON.stringify(DictationSettingsSchema.parse(next)));
      return status();
    },

    /** Baja el modelo en segundo plano; el progreso llega por `notify`. */
    async download(id: WhisperModelId): Promise<DictationStatus> {
      if (downloading) return status();
      const model = whisperModel(id);
      error = null;
      downloading = { model: id, receivedBytes: 0, totalBytes: model.sizeMiB * 1024 * 1024 };
      abort = new AbortController();
      void (async () => {
        try {
          await mkdir(modelsDir, { recursive: true });
          await downloadVerified(
            modelUrl(model),
            modelPath(id),
            model.sha1,
            (received, total) => {
              downloading = { model: id, receivedBytes: received, totalBytes: total };
              void changed();
            },
            abort?.signal,
          );
        } catch (failure) {
          if (!abort?.signal.aborted) {
            error = String(failure instanceof Error ? failure.message : failure).slice(0, 500);
          }
        } finally {
          downloading = null;
          abort = null;
          await changed();
        }
      })();
      return status();
    },

    cancelDownload(): void {
      abort?.abort();
    },

    async removeModel(id: WhisperModelId): Promise<DictationStatus> {
      await rm(modelPath(id), { force: true });
      return status();
    },

    /** `brew install whisper-cpp`, el mismo camino que usarías tú en la terminal. */
    async install(): Promise<DictationStatus> {
      if (installing) return status();
      const brew = await which('brew');
      if (!brew) {
        error = 'No encuentro Homebrew. Instálalo desde brew.sh o instala whisper.cpp a mano.';
        return status();
      }
      installing = true;
      error = null;
      void (async () => {
        try {
          await run(brew, ['install', 'whisper-cpp'], {
            timeout: 15 * 60_000,
            maxBuffer: 8 * 1024 * 1024,
            env: { ...process.env, HOMEBREW_NO_AUTO_UPDATE: '1' },
          });
        } catch (failure) {
          error = String(failure instanceof Error ? failure.message : failure).slice(0, 500);
        } finally {
          installing = false;
          await changed();
        }
      })();
      return status();
    },

    /** Transcribe un WAV de 16 kHz mono con el modelo y el idioma elegidos. */
    async transcribe(wav: Uint8Array): Promise<TranscribeResult> {
      if (wav.length > MAX_WAV_BYTES || !isWav(wav)) {
        return { ok: false, reason: 'audio', detail: null };
      }
      const current = settings();
      const cli = await which('whisper-cli');
      if (!cli) return { ok: false, reason: 'cli', detail: null };
      const model = modelPath(current.model);
      if (!existsSync(model)) return { ok: false, reason: 'model', detail: null };
      const dir = await mkdtemp(join(tmpdir(), 'chalkteacher-dictado-'));
      const file = join(dir, 'grabacion.wav');
      try {
        await writeFile(file, wav);
        const { stdout } = await run(
          cli,
          whisperArgs(model, file, current.language, availableParallelism()),
          {
            timeout: 180_000,
            maxBuffer: 4 * 1024 * 1024,
          },
        );
        return { ok: true, text: cleanTranscript(stdout) };
      } catch (failure) {
        const detail = String(failure instanceof Error ? failure.message : failure);
        return { ok: false, reason: 'failed', detail: detail.slice(0, 300) };
      } finally {
        // La grabación no se guarda: en cuanto hay texto, se borra.
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}

export type Whisper = ReturnType<typeof createWhisper>;
