import { describe, expect, it } from 'vitest';
import {
  cleanTranscript,
  DEFAULT_DICTATION,
  effectiveEngine,
  encodeWav,
  insertDictation,
  isWav,
  modelUrl,
  whisperArgs,
  whisperModel,
  type DictationStatus,
} from './dictation';

const status = (
  over: Partial<Pick<DictationStatus, 'whisperCli' | 'downloaded' | 'settings' | 'macAvailable'>>,
) => ({
  whisperCli: null,
  downloaded: [],
  settings: DEFAULT_DICTATION,
  macAvailable: true,
  ...over,
});

describe('dictado', () => {
  it('sin elegir: el del Mac hasta que Whisper está listo, y luego Whisper', () => {
    expect(effectiveEngine(status({}))).toBe('mac');
    expect(effectiveEngine(status({ whisperCli: '/opt/homebrew/bin/whisper-cli' }))).toBe('mac');
    expect(
      effectiveEngine(
        status({
          whisperCli: '/opt/homebrew/bin/whisper-cli',
          downloaded: ['large-v3-turbo-q5_0'],
        }),
      ),
    ).toBe('whisper');
  });

  it('respeta lo que elegiste, si puede funcionar', () => {
    const ready = { whisperCli: '/x/whisper-cli', downloaded: ['large-v3-turbo-q5_0' as const] };
    expect(
      effectiveEngine(status({ ...ready, settings: { ...DEFAULT_DICTATION, engine: 'mac' } })),
    ).toBe('mac');
    // Whisper elegido pero sin modelo: se queda el del Mac mientras tanto.
    expect(effectiveEngine(status({ settings: { ...DEFAULT_DICTATION, engine: 'whisper' } }))).toBe(
      'mac',
    );
    expect(effectiveEngine(status({ macAvailable: false }))).toBeNull();
  });

  it('el WAV lleva su cabecera y las muestras en 16 bits', () => {
    const wav = encodeWav(new Float32Array([0, 1, -1, 2]));
    expect(wav.length).toBe(44 + 8);
    expect(isWav(wav)).toBe(true);
    const view = new DataView(wav.buffer);
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getInt16(46, true)).toBe(0x7fff);
    expect(view.getInt16(48, true)).toBe(-0x8000);
    expect(view.getInt16(50, true)).toBe(0x7fff); // recortado a 1
    expect(isWav(new Uint8Array(100))).toBe(false);
  });

  it('pide a whisper-cli solo texto, en el idioma elegido', () => {
    expect(whisperArgs('/m.bin', '/a.wav', 'es')).toEqual([
      '-m',
      '/m.bin',
      '-f',
      '/a.wav',
      '-l',
      'es',
      '-t',
      '4',
      '-nt',
      '-np',
      '-sns',
    ]);
    expect(whisperArgs('/m.bin', '/a.wav', 'auto', 10)).toContain('10');
    expect(modelUrl(whisperModel('base'))).toBe(
      'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin',
    );
  });

  it('limpia silencios y ruidos, pero no los paréntesis normales', () => {
    expect(cleanTranscript('\n [BLANK_AUDIO]\n')).toBe('');
    expect(cleanTranscript(' Hola, profesor.\n (música) Revisa la tarea (la tres).\n')).toBe(
      'Hola, profesor. Revisa la tarea (la tres).',
    );
  });

  it('mete lo dictado donde estaba el cursor', () => {
    expect(insertDictation('', 'hola', 0)).toEqual({ text: 'hola', cursor: 4 });
    expect(insertDictation('Revisa la', 'tarea tres', 9)).toEqual({
      text: 'Revisa la tarea tres',
      cursor: 20,
    });
    expect(insertDictation('ab', 'x', 1)).toEqual({ text: 'a x b', cursor: 3 });
    expect(insertDictation('a b', 'z', 1, 2)).toEqual({ text: 'a z b', cursor: 3 });
    expect(insertDictation('abc', '', 1)).toEqual({ text: 'abc', cursor: 1 });
  });
});
