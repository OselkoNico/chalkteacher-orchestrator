import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { LiveEvent } from '../../src/core/live';
import {
  TEACHER_JSON_SCHEMA,
  teacherSystemPrompt,
  TeacherReplySchema,
  animalName,
  type TeacherAsk,
  type TeacherConfig,
  type TeacherMemory,
  type TeacherResult,
} from '../../src/core/teacherBrain';

/** Lo que contesta un turno; la memoria la guarda después quien lo llama. */
export type TeacherTurn = Omit<TeacherResult, 'remembered' | 'memoryFull'>;
import type { Effort } from '../../src/core/types';
import type { Skill } from '../../src/core/skills';
import { createClaudeParser } from './claude';
import { createCodexParser } from './codex';
import type { CliParser } from './parser';
import type { ProviderLimits } from '../../src/core/limits';
import { projectNotes } from './projectNotes';
import { runCli, type RunOptions } from './runner';

/**
 * El Profesor Búho real: el CLI oficial que elijas (Claude Code o Codex), con
 * tu suscripción, en la raíz del repositorio y con permisos de SOLO LECTURA.
 * No edita, no ejecuta órdenes y no tiene MCP: nunca necesita pedir permiso,
 * así que el chat no se llena de avisos. Contesta en JSON con un esquema fijo.
 * Lo pequeño que decide hacer él mismo no pasa por aquí: la app lo lanza como
 * la tarea de un alumno (src/core/engine.ts), en su carpeta y con su guardia.
 */

const EFFORT: Record<Effort, string> = { baja: 'low', media: 'medium', alta: 'high' };

/** Un turno del profesor no debería pasar de unos minutos. */
const TEACHER_TIMEOUT = 5 * 60_000;

export function teacherClaudeArgs(
  config: TeacherConfig,
  sessionId: string | null,
  systemPrompt: string,
): string[] {
  return [
    ...(sessionId ? ['--resume', sessionId] : []),
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--model',
    config.model,
    '--effort',
    EFFORT[config.effort],
    // Solo mirar: ni Bash, ni editar, ni web, ni MCP, ni comandos.
    '--tools',
    'Read,Glob,Grep',
    '--permission-mode',
    'dontAsk',
    '--strict-mcp-config',
    // Sin los ajustes del repositorio: uno ajeno podría traer hooks, que Claude
    // Code ejecuta sin preguntar. Su CLAUDE.md se lo da la app (projectNotes.ts).
    '--setting-sources',
    'user',
    '--disable-slash-commands',
    '--system-prompt',
    systemPrompt,
    '--json-schema',
    JSON.stringify(TEACHER_JSON_SCHEMA),
  ];
}

export function teacherCodexArgs(
  config: TeacherConfig,
  sessionId: string | null,
  schemaFile: string,
): string[] {
  const common = [
    '--json',
    '-m',
    config.model,
    '-c',
    `model_reasoning_effort="${EFFORT[config.effort]}"`,
    '--output-schema',
    schemaFile,
  ];
  // El mensaje llega por la entrada estándar («-»): nunca se confunde con una opción.
  if (sessionId) {
    return ['exec', 'resume', ...common, '-c', 'sandbox_mode="read-only"', sessionId, '-'];
  }
  return ['exec', '--sandbox', 'read-only', ...common, '-'];
}

export interface TeacherDeps {
  /** Carpeta de datos de la app, donde se deja el esquema para Codex. */
  dataDir: string;
  onActivity: (text: string) => void;
  /** Lo que el CLI cuenta de tus límites de 5 horas y semanal. */
  onLimits?: (limits: ProviderLimits) => void;
  /** La memoria del profesor para este repositorio (general y del proyecto). */
  memory?: (repo: string) => TeacherMemory;
  /** Las skills del repositorio (solo su resumen): se leen al empezar cada sesión. */
  skills?: (repo: string) => Promise<Skill[]>;
  /** Para las pruebas: otro programa en lugar del CLI de verdad. */
  command?: (config: TeacherConfig) => string;
  run?: (options: RunOptions) => ReturnType<typeof runCli>;
  timeoutMs?: number;
}

export function createTeacher(deps: TeacherDeps) {
  let current: AbortController | null = null;
  /**
   * Las instrucciones con la memoria se fijan al empezar cada sesión y no
   * cambian a mitad: así la caché del prompt sigue valiendo en cada turno.
   */
  const prompts = new Map<string, string>();

  async function ask(request: TeacherAsk, repo: string): Promise<TeacherTurn> {
    current?.abort();
    const controller = new AbortController();
    current = controller;
    const { config, sessionId } = request;
    let parser: CliParser;
    let args: string[];
    let prompt = request.prompt;
    let model: string | null = null;
    const system =
      (sessionId ? prompts.get(sessionId) : undefined) ??
      teacherSystemPrompt(animalName(config.animal), deps.memory?.(repo), {
        personality: config.personality,
        skills: (await deps.skills?.(repo).catch(() => [])) ?? [],
        // Codex lee él mismo su AGENTS.md.
        notes: config.provider === 'claude' ? await projectNotes(repo) : '',
      });

    if (config.provider === 'claude') {
      parser = createClaudeParser(repo);
      args = teacherClaudeArgs(config, sessionId, system);
    } else {
      parser = createCodexParser(repo);
      const schemaFile = join(deps.dataDir, 'profesor-esquema.json');
      await writeFile(schemaFile, JSON.stringify(TEACHER_JSON_SCHEMA));
      args = teacherCodexArgs(config, sessionId, schemaFile);
      // Codex no tiene opción de instrucciones de sistema: van al principio de la sesión.
      if (!sessionId) prompt = `${system}\n\n${prompt}`;
    }

    const outcome = await (deps.run ?? runCli)({
      command: deps.command?.(config) ?? config.provider,
      args,
      cwd: repo,
      prompt,
      parser,
      onEvent: (event: LiveEvent) => {
        if (event.kind === 'modelo') model = event.model;
        if (event.kind === 'cuota') deps.onLimits?.(event.limits);
        const activity = describe(event);
        if (activity) deps.onActivity(activity);
      },
      signal: controller.signal,
      timeoutMs: deps.timeoutMs ?? TEACHER_TIMEOUT,
    });
    if (current === controller) current = null;
    if (outcome.sessionId) prompts.set(outcome.sessionId, system);

    const base = {
      sessionId: outcome.sessionId,
      usage: outcome.usage,
      model: model ?? config.model,
    };
    if (!outcome.ok) {
      return {
        ...base,
        ok: false,
        answer: null,
        error: outcome.error ?? 'El profesor no contestó.',
      };
    }
    const answer = parseAnswer(outcome.summary);
    if (!answer) {
      return {
        ...base,
        ok: false,
        answer: null,
        error: 'El profesor contestó en un formato que no entiendo. Prueba otra vez.',
      };
    }
    return { ...base, ok: true, answer, error: null };
  }

  return {
    ask,
    stop() {
      current?.abort();
    },
  };
}

/** La respuesta en JSON, validada. Admite que venga envuelta en un bloque de código. */
export function parseAnswer(raw: string | null) {
  if (!raw) return null;
  const text = raw.trim();
  // Primero tal cual. Un bloque de código solo si envuelve toda la respuesta: si
  // no, un ``` dentro de su mensaje (una skill, un ejemplo) se tomaba por el JSON.
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(text)?.[1];
  const braces = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  for (const candidate of [text, fenced, braces]) {
    if (!candidate) continue;
    try {
      const parsed = TeacherReplySchema.safeParse(JSON.parse(candidate));
      if (parsed.success) return parsed.data;
    } catch {
      // Se prueba la siguiente forma.
    }
  }
  return null;
}

/** Lo que enseña el chat mientras piensa: qué lee o busca. Sus mensajes intermedios no. */
function describe(event: LiveEvent): string | null {
  if (event.kind !== 'herramienta') return null;
  if (event.tool === 'Leer') return `Leyendo ${event.target}`;
  if (event.tool === 'Buscar') return `Buscando ${event.target}`;
  if (event.tool === 'Terminal') return `Mirando ${event.target}`.slice(0, 300);
  return null;
}
