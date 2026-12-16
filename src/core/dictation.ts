import { z } from 'zod';

/**
 * El dictado de la app. Dos motores:
 * - `mac`: el dictado de macOS (el de pulsar dos veces Fn). La app no ve el audio.
 * - `whisper`: la app graba el micro y lo transcribe en este Mac con
 *   whisper.cpp (`whisper-cli`) y un modelo que se baja una vez. Nada sale del
 *   ordenador y no cuesta nada.
 *
 * La transcripción vive en el proceso principal y recibe un WAV: el día que
 * haya web para el móvil, el móvil manda su grabación al Mac y usa lo mismo.
 */

export const DICTATION_ENGINES = ['mac', 'whisper'] as const;
export const DictationEngineSchema = z.enum(DICTATION_ENGINES);
export type DictationEngine = z.infer<typeof DictationEngineSchema>;

/** `auto`: Whisper adivina el idioma de cada grabación. */
export const DICTATION_LANGUAGES = ['auto', 'es', 'en'] as const;
export const DictationLanguageSchema = z.enum(DICTATION_LANGUAGES);
export type DictationLanguage = z.infer<typeof DictationLanguageSchema>;

export interface WhisperModel {
  id: string;
  /** Nombre del archivo en Hugging Face (ggerganov/whisper.cpp) y en el disco. */
  file: string;
  /** Tamaño en MiB, para avisarte antes de bajarlo. */
  sizeMiB: number;
  /** SHA-1 que publica whisper.cpp (models/README.md): la descarga se comprueba con él. */
  sha1: string;
}

/**
 * Los modelos que ofrece la app. large-v3-turbo (cuantizado) es el que mejor
 * sale en un Mac con Apple Silicon: casi la calidad de large-v3 y rápido con
 * Metal. base, para Macs más lentos o con poco disco.
 */
export const WHISPER_MODELS = [
  {
    id: 'large-v3-turbo-q5_0',
    file: 'ggml-large-v3-turbo-q5_0.bin',
    sizeMiB: 547,
    sha1: 'e050f7970618a659205450ad97eb95a18d69c9ee',
  },
  {
    id: 'small',
    file: 'ggml-small.bin',
    sizeMiB: 466,
    sha1: '55356645c2b361a969dfd0ef2c5a50d530afd8d5',
  },
  {
    id: 'base',
    file: 'ggml-base.bin',
    sizeMiB: 142,
    sha1: '465707469ff3a37a2b9b8d8f89f2f99de7299dac',
  },
] as const satisfies readonly WhisperModel[];

export const WhisperModelIdSchema = z.enum(['large-v3-turbo-q5_0', 'small', 'base']);
export type WhisperModelId = z.infer<typeof WhisperModelIdSchema>;
export const DEFAULT_WHISPER_MODEL: WhisperModelId = 'large-v3-turbo-q5_0';

export function whisperModel(id: WhisperModelId): WhisperModel {
  return WHISPER_MODELS.find((model) => model.id === id) ?? WHISPER_MODELS[0];
}

export function modelUrl(model: WhisperModel): string {
  return `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${model.file}`;
}

/** Lo que eliges en Ajustes. `engine: null`: aún sin elegir (ver `effectiveEngine`). */
export const DictationSettingsSchema = z.object({
  engine: DictationEngineSchema.nullable(),
  language: DictationLanguageSchema,
  model: WhisperModelIdSchema,
});
export type DictationSettings = z.infer<typeof DictationSettingsSchema>;

export const DEFAULT_DICTATION: DictationSettings = {
  engine: null,
  language: 'auto',
  model: DEFAULT_WHISPER_MODEL,
};

export const DownloadProgressSchema = z.object({
  model: WhisperModelIdSchema,
  receivedBytes: z.number().int().nonnegative(),
  totalBytes: z.number().int().nonnegative().nullable(),
});
export type DownloadProgress = z.infer<typeof DownloadProgressSchema>;

/** Lo que necesita la ventana para el botón del micro y la sección de Ajustes. */
export const DictationStatusSchema = z.object({
  settings: DictationSettingsSchema,
  /** El motor que usa ahora el botón del micro. null: aquí no hay dictado. */
  engine: DictationEngineSchema.nullable(),
  /** Hay dictado de macOS. */
  macAvailable: z.boolean(),
  /** La ruta de whisper-cli en tu PATH, o null si no está. */
  whisperCli: z.string().max(500).nullable(),
  /** Hay Homebrew: la app puede instalarte whisper.cpp. */
  brewAvailable: z.boolean(),
  /** Los modelos ya descargados. */
  downloaded: z.array(WhisperModelIdSchema),
  downloading: DownloadProgressSchema.nullable(),
  installing: z.boolean(),
  /** El último error al bajar o instalar, para enseñarlo. */
  error: z.string().max(500).nullable(),
});
export type DictationStatus = z.infer<typeof DictationStatusSchema>;

/** Whisper se puede usar: está el CLI y el modelo elegido ya está bajado. */
export function whisperReady(
  status: Pick<DictationStatus, 'whisperCli' | 'downloaded' | 'settings'>,
): boolean {
  return status.whisperCli !== null && status.downloaded.includes(status.settings.model);
}

/**
 * Qué motor usa el botón del micro. Si elegiste uno, ese (si puede funcionar).
 * Si no, Whisper en cuanto esté listo y, mientras tanto, el dictado del Mac.
 */
export function effectiveEngine(
  status: Pick<DictationStatus, 'whisperCli' | 'downloaded' | 'settings' | 'macAvailable'>,
): DictationEngine | null {
  const whisper = whisperReady(status);
  const chosen = status.settings.engine;
  if (chosen === 'whisper' && whisper) return 'whisper';
  if (chosen === 'mac' && status.macAvailable) return 'mac';
  if (whisper) return 'whisper';
  return status.macAvailable ? 'mac' : null;
}

/** Lo que devuelve transcribir. Sin excepciones por IPC: la ventana pone el texto en tu idioma. */
export type TranscribeResult =
  | { ok: true; text: string }
  | { ok: false; reason: 'audio' | 'cli' | 'model' | 'failed'; detail: string | null };

/** El audio que espera Whisper: 16 kHz, mono. */
export const WHISPER_SAMPLE_RATE = 16_000;
/** Grabación más larga: 5 minutos. El botón para solo al llegar. */
export const MAX_RECORDING_SECONDS = 300;
/** Lo que ocupa el WAV de la grabación más larga, con su cabecera y algo de margen. */
export const MAX_WAV_BYTES = MAX_RECORDING_SECONDS * WHISPER_SAMPLE_RATE * 2 + 1024;

/** WAV PCM de 16 bits, mono, a partir de muestras entre -1 y 1. */
export function encodeWav(samples: Float32Array, sampleRate = WHISPER_SAMPLE_RATE): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // formato PCM; debajo, 1 canal
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return bytes;
}

/** Parece un WAV (cabecera RIFF/WAVE) y no un archivo cualquiera. */
export function isWav(bytes: Uint8Array): boolean {
  if (bytes.length < 44) return false;
  const tag = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  return tag(0) === 'RIFF' && tag(8) === 'WAVE';
}

/** Argumentos de whisper-cli: texto a secas por stdout, sin marcas de tiempo ni registros, con los hilos que dé el Mac. */
export function whisperArgs(
  modelPath: string,
  wavPath: string,
  language: DictationLanguage,
  threads = 4,
): string[] {
  const t = String(Math.max(1, Math.min(16, Math.floor(threads))));
  return ['-m', modelPath, '-f', wavPath, '-l', language, '-t', t, '-nt', '-np', '-sns'];
}

/**
 * El texto de whisper-cli, limpio: un párrafo, sin las marcas que pone para
 * silencios o ruidos ([BLANK_AUDIO], (música)…).
 */
export function cleanTranscript(stdout: string): string {
  return stdout
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\((?:[^)]*)\)/g, (match) =>
      /^\((?:music|música|noise|ruido|silence|silencio|applause|aplausos|risas|laughs?)\)$/i.test(
        match,
      )
        ? ' '
        : match,
    )
    .replace(/\s+/g, ' ')
    .trim();
}

/** Pone lo dictado donde estaba el cursor, con un espacio a cada lado si hace falta. */
export function insertDictation(
  text: string,
  dictated: string,
  start: number,
  end: number = start,
): { text: string; cursor: number } {
  if (!dictated) return { text, cursor: end };
  const before = text.slice(0, start);
  const after = text.slice(end);
  const lead = before && !/\s$/.test(before) ? ' ' : '';
  const trail = after && !/^\s/.test(after) ? ' ' : '';
  const piece = lead + dictated + trail;
  return { text: before + piece + after, cursor: before.length + lead.length + dictated.length };
}
