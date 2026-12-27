import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_TEACHER } from '../../src/core/teacherBrain';
import { createTeacher, parseAnswer, teacherClaudeArgs, teacherCodexArgs } from './teacher';

const answer = { reply: 'Hola', ficha: null, ready: false, doItMyself: false, remember: [] };

describe('profesor real en el proceso principal', () => {
  it('Claude solo puede leer, sin MCP ni comandos, y sigue su sesión', () => {
    const args = teacherClaudeArgs(DEFAULT_TEACHER, 'abcdef12-3456', 'instrucciones');
    expect(args.slice(0, 2)).toEqual(['--resume', 'abcdef12-3456']);
    expect(args[args.indexOf('--tools') + 1]).toBe('Read,Glob,Grep');
    expect(args[args.indexOf('--model') + 1]).toBe('opus');
    expect(args[args.indexOf('--effort') + 1]).toBe('medium');
    expect(args).toContain('--strict-mcp-config');
    // Sin los ajustes del repositorio: sus hooks no se ejecutan.
    expect(args[args.indexOf('--setting-sources') + 1]).toBe('user');
    expect(args).toContain('--json-schema');
    expect(args).not.toContain('--bare');
  });

  it('Codex va en solo lectura, con su modelo y el esquema', () => {
    const config = {
      ...DEFAULT_TEACHER,
      provider: 'codex' as const,
      model: 'gpt-6.2-sol',
      effort: 'alta' as const,
    };
    const first = teacherCodexArgs(config, null, '/tmp/e.json');
    expect(first).toEqual(expect.arrayContaining(['--sandbox', 'read-only', '-m', 'gpt-6.2-sol']));
    expect(first).toContain('model_reasoning_effort="high"');
    expect(first.at(-1)).toBe('-');
    const again = teacherCodexArgs(config, 'abcdef12-3456', '/tmp/e.json');
    expect(again.slice(0, 2)).toEqual(['exec', 'resume']);
    expect(again).toContain('sandbox_mode="read-only"');
  });

  it('lee la respuesta en JSON, también dentro de un bloque de código', () => {
    expect(parseAnswer(JSON.stringify(answer))).toEqual(answer);
    expect(parseAnswer('```json\n' + JSON.stringify(answer) + '\n```')).toEqual(answer);
    expect(parseAnswer('no es json')).toBeNull();
    // Un bloque de código dentro de su mensaje no se confunde con la respuesta.
    const withCode = { ...answer, reply: 'La skill:\n```md\n---\nname: x\n---\n```' };
    expect(parseAnswer(JSON.stringify(withCode))).toEqual(withCode);
    expect(parseAnswer(`Aquí va:\n${JSON.stringify(withCode)}`)).toEqual(withCode);
  });

  it('a Codex le da las instrucciones solo al empezar la sesión', async () => {
    const prompts: string[] = [];
    const teacher = createTeacher({
      dataDir: mkdtempSync(join(tmpdir(), 'profesor-')),
      onActivity: () => undefined,
      run: (options) => {
        prompts.push(options.prompt);
        return Promise.resolve({
          ok: true,
          summary: JSON.stringify(answer),
          error: null,
          usage: null,
          sessionId: 'abcdef12-3456',
          denied: null,
        });
      },
    });
    const config = {
      ...DEFAULT_TEACHER,
      provider: 'codex' as const,
      model: 'gpt-6.2-sol',
      effort: 'media' as const,
    };
    const first = await teacher.ask({ config, prompt: 'hola', sessionId: null }, '/repo');
    expect(first.ok).toBe(true);
    expect(first.answer?.reply).toBe('Hola');
    await teacher.ask({ config, prompt: 'otra', sessionId: 'abcdef12-3456' }, '/repo');
    expect(prompts[0]).toContain('Profesor Búho');
    expect(prompts[1]).toBe('otra');
  });

  it('las skills y la personalidad entran al empezar la sesión, y solo entonces', async () => {
    const prompts: string[] = [];
    let scans = 0;
    const teacher = createTeacher({
      dataDir: mkdtempSync(join(tmpdir(), 'profesor-')),
      onActivity: () => undefined,
      skills: () => {
        scans += 1;
        return Promise.resolve([
          {
            name: 'deploy',
            description: 'Deploy the app',
            path: '.claude/skills/deploy/SKILL.md',
            committed: true,
          },
        ]);
      },
      run: (options) => {
        prompts.push(options.prompt);
        return Promise.resolve({
          ok: true,
          summary: JSON.stringify(answer),
          error: null,
          usage: null,
          sessionId: 'abcdef12-3456',
          denied: null,
        });
      },
    });
    const config = {
      ...DEFAULT_TEACHER,
      provider: 'codex' as const,
      model: 'gpt-6.2-sol',
      personality: 'cercano' as const,
    };
    await teacher.ask({ config, prompt: 'hola', sessionId: null }, '/repo');
    await teacher.ask({ config, prompt: 'otra', sessionId: 'abcdef12-3456' }, '/repo');
    expect(prompts[0]).toContain('- deploy: Deploy the app (.claude/skills/deploy/SKILL.md)');
    expect(prompts[0]).toContain('Tu personalidad: cercano');
    expect(scans).toBe(1);
  });

  it('si contesta mal, lo dice en vez de inventar la ficha', async () => {
    const teacher = createTeacher({
      dataDir: tmpdir(),
      onActivity: () => undefined,
      run: () =>
        Promise.resolve({
          ok: true,
          summary: 'texto libre',
          error: null,
          usage: null,
          sessionId: null,
          denied: null,
        }),
    });
    const result = await teacher.ask(
      { config: DEFAULT_TEACHER, prompt: 'x', sessionId: null },
      '/r',
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain('formato');
  });
});

describe('memoria en las instrucciones', () => {
  it('se fija al empezar la sesión y no cambia a mitad (la caché sigue valiendo)', async () => {
    const systems: string[] = [];
    let memory = { general: '- Primero', proyecto: '' };
    const teacher = createTeacher({
      dataDir: tmpdir(),
      onActivity: () => undefined,
      memory: () => memory,
      run: (options) => {
        systems.push(options.args[options.args.indexOf('--system-prompt') + 1] ?? '');
        return Promise.resolve({
          ok: true,
          summary: JSON.stringify(answer),
          error: null,
          usage: null,
          sessionId: 'abcdef12-3456',
          denied: null,
        });
      },
    });
    await teacher.ask({ config: DEFAULT_TEACHER, prompt: 'a', sessionId: null }, '/r');
    memory = { general: '- Primero\n- Segundo', proyecto: '' };
    await teacher.ask({ config: DEFAULT_TEACHER, prompt: 'b', sessionId: 'abcdef12-3456' }, '/r');
    await teacher.ask({ config: DEFAULT_TEACHER, prompt: 'c', sessionId: null }, '/r');
    expect(systems[0]).toContain('- Primero');
    expect(systems[1]).toBe(systems[0]);
    expect(systems[2]).toContain('- Segundo');
  });
});
