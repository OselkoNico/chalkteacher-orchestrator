import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { downloadVerified } from './whisper';

const body = new TextEncoder().encode('modelo de mentira');
const sha1 = createHash('sha1').update(body).digest('hex');
const fakeFetch = (status = 200) =>
  (() =>
    Promise.resolve(
      new Response(status === 200 ? body : null, {
        status,
        headers: { 'content-length': String(body.length) },
      }),
    )) as unknown as typeof fetch;

describe('bajar el modelo de Whisper', () => {
  it('lo guarda solo si su huella coincide', async () => {
    const dest = join(mkdtempSync(join(tmpdir(), 'whisper-')), 'ggml-base.bin');
    const seen: number[] = [];
    await downloadVerified(
      'https://x/m.bin',
      dest,
      sha1,
      (n) => seen.push(n),
      undefined,
      fakeFetch(),
    );
    expect(readFileSync(dest, 'utf8')).toBe('modelo de mentira');
    expect(existsSync(`${dest}.part`)).toBe(false);
    expect(seen.at(-1)).toBe(body.length);
  });

  it('con otra huella no deja nada en el disco', async () => {
    const dest = join(mkdtempSync(join(tmpdir(), 'whisper-')), 'ggml-base.bin');
    await expect(
      downloadVerified('https://x/m.bin', dest, 'f'.repeat(40), () => {}, undefined, fakeFetch()),
    ).rejects.toThrow(/huella/);
    expect(existsSync(dest)).toBe(false);
    expect(existsSync(`${dest}.part`)).toBe(false);
  });

  it('si el servidor falla, lo dice', async () => {
    const dest = join(mkdtempSync(join(tmpdir(), 'whisper-')), 'ggml-base.bin');
    await expect(
      downloadVerified('https://x/m.bin', dest, sha1, () => {}, undefined, fakeFetch(404)),
    ).rejects.toThrow(/404/);
  });
});
