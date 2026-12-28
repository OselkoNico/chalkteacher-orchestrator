import { useCallback, useEffect, useRef, useState, type Dispatch } from 'react';
import type { Action } from './core/engine';
import { formatTokens } from './core/live';
import { cronLabel } from './core/cron';
import {
  animalName,
  buildTeacherPrompt,
  EMPTY_MEMORY,
  fichaToInput,
  TeacherActivitySchema,
  TeacherConfigSchema,
  TeacherMemorySchema,
  TeacherModelsSchema,
  TeacherResultSchema,
  programadaLabel,
  teacherTitle,
  withoutClaude,
  type Ficha,
  type TeacherConfig,
  type TeacherMemory,
  type TeacherModels,
} from './core/teacherBrain';
import type { ClassroomState, Usage } from './core/types';
import { literalRequest } from './core/odd';
import { compactRecap, shouldCompact } from './core/compaction';
import { desktopBridge } from './desktop';
import { t } from './i18n';

/** Un mensaje del chat tal como lo añade el profesor real. */
export interface TeacherLine {
  from: 'tu' | 'profesor';
  text: string;
  markdown?: boolean;
  /** «opus · 12 mil tokens»: con qué pensó y cuánto gastó ese turno. */
  meta?: string;
}

/** El saludo de un profesor recién contratado: el chat empieza con él. */
export function hiredGreeting(config: TeacherConfig): TeacherLine {
  return {
    from: 'profesor',
    text: t.teacherLines.hired(teacherTitle(config)),
  };
}

/**
 * El profesor, en la ventana. Cada proyecto tiene el suyo: existe en la app de
 * escritorio y con un repositorio elegido; hasta entonces el chat solo explica
 * qué falta. El modelo solo propone la ficha: apuntarla en la
 * pizarra lo hace este código cuando Osel la confirma, validándola otra vez.
 */
export function useTeacher(
  state: ClassroomState,
  send: Dispatch<Action>,
  repo: string | null,
  say: (lines: TeacherLine[]) => void,
  /** Vacía el chat y lo empieza con estas líneas (al cambiar de profesor). */
  restartChat: (lines: TeacherLine[]) => void,
  /** En Windows no trabajan los alumnos Claude: no se cuenta con ellos. */
  noClaude = false,
) {
  const bridge = desktopBridge();
  /** El profesor de este proyecto. null: aún no hay (o no estás en la app de escritorio). */
  const [config, setConfigState] = useState<TeacherConfig | null>(null);
  /** El proyecto del que ya se ha leído el profesor (null: ninguno todavía). */
  const [knownFor, setKnownFor] = useState<string | null>(null);
  const [models, setModels] = useState<TeacherModels>({ claude: [], codex: [] });
  const [memory, setMemoryState] = useState<TeacherMemory>(EMPTY_MEMORY);
  /** Animales que ya son profesor de otro proyecto. */
  const [taken, setTaken] = useState<string[]>([]);
  const [ficha, setFicha] = useState<Ficha | null>(null);
  const [ready, setReady] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [activity, setActivity] = useState<string | null>(null);
  /** La sesión del CLI de esta ficha: así no relee el repositorio en cada mensaje. */
  const session = useRef<string | null>(null);
  /** Cada turno lleva un número: la respuesta de uno cancelado se descarta. */
  const turn = useRef(0);
  /**
   * El resumen con el que empieza la próxima sesión, si la anterior se ha
   * comprimido por larga (compaction.ts). Lo monta la app, sin gastar tokens.
   */
  const recap = useRef<string | null>(null);
  /** Su última respuesta: con ella se monta el resumen si comprimes a mano (/compact). */
  const lastReply = useRef<string | null>(null);
  /** Lo que movió el último turno, para /status y /context. */
  const [lastUsage, setLastUsage] = useState<Usage | null>(null);
  /**
   * Lo que le has dicho al profesor para esta ficha, tal cual: va literal en
   * el encargo del alumno (ODD), sin que el modelo lo resuma.
   */
  const [said, setSaid] = useState<string[]>([]);

  useEffect(() => {
    if (!bridge) return;
    bridge.teacherModels().then(
      (list) => {
        const parsed = TeacherModelsSchema.safeParse(list);
        if (parsed.success) setModels(parsed.data);
      },
      (error: unknown) => console.error('No se pudieron leer los modelos', error),
    );
    return bridge.onTeacherActivity((message) => {
      const parsed = TeacherActivitySchema.safeParse(message);
      if (parsed.success) setActivity(parsed.data.text);
    });
  }, [bridge]);

  const loadMemory = useCallback(() => {
    if (!bridge) return;
    bridge.getTeacherMemory().then(
      (saved) => {
        const parsed = TeacherMemorySchema.safeParse(saved);
        setMemoryState(parsed.success ? parsed.data : EMPTY_MEMORY);
      },
      (error: unknown) => console.error('No se pudo leer la memoria del profesor', error),
    );
  }, [bridge]);

  // Al cambiar de proyecto, su profesor y su memoria.
  useEffect(() => {
    if (!bridge || !repo) return;
    let live = true;
    turn.current += 1;
    session.current = null;
    bridge
      .getTeacherConfig()
      .then(
        (saved) => {
          const parsed = TeacherConfigSchema.safeParse(saved);
          if (live) setConfigState(parsed.success ? parsed.data : null);
        },
        (error: unknown) => console.error('No se pudo leer el profesor', error),
      )
      .finally(() => {
        if (live) setKnownFor(repo);
      });
    loadMemory();
    bridge.teachersTaken().then(
      (list) => live && setTaken(list.filter((a) => typeof a === 'string').slice(0, 50)),
      (error: unknown) => console.error('No se pudieron leer los otros profesores', error),
    );
    return () => {
      live = false;
    };
  }, [bridge, repo, loadMemory]);

  /** En la app y con proyecto, pero sin profesor contratado todavía. */
  const mustHire = bridge !== undefined && repo !== null && knownFor === repo && config === null;
  const available = bridge !== undefined && repo !== null && config !== null;

  const forget = useCallback(() => {
    turn.current += 1;
    session.current = null;
    recap.current = null;
    lastReply.current = null;
    setLastUsage(null);
    setFicha(null);
    setSaid([]);
    setReady(false);
    setThinking(false);
    setActivity(null);
  }, []);

  /**
   * Contrata a un profesor o cambia con qué piensa. Otro animal es otro
   * profesor: el chat empieza de cero. Otra IA u otro modelo no puede seguir
   * la conversación del CLI, pero la memoria se queda: la guarda la app.
   */
  const setConfig = useCallback(
    (next: TeacherConfig) => {
      const parsed = TeacherConfigSchema.safeParse(next);
      if (!parsed.success || !bridge) return;
      const newTeacher = config === null || parsed.data.animal !== config.animal;
      const sameMind =
        config !== null &&
        parsed.data.provider === config.provider &&
        parsed.data.model === config.model &&
        parsed.data.effort === config.effort &&
        (parsed.data.personality ?? 'directo') === (config.personality ?? 'directo');
      setConfigState(parsed.data);
      if (newTeacher) {
        if (thinking) void bridge.stopTeacher();
        forget();
        restartChat([hiredGreeting(parsed.data)]);
      } else if (!sameMind) {
        session.current = null;
      }
      bridge.setTeacherConfig(parsed.data).catch((error: unknown) => {
        console.error('No se pudo guardar el profesor', error);
      });
    },
    [bridge, config, thinking, forget, restartChat],
  );

  /** Tras jubilarlo: el proyecto se queda sin profesor y sin su memoria. */
  const retired = useCallback(() => {
    forget();
    setConfigState(null);
    loadMemory();
  }, [forget, loadMemory]);

  const setMemory = useCallback(
    async (next: TeacherMemory): Promise<boolean> => {
      const parsed = TeacherMemorySchema.safeParse(next);
      if (!parsed.success || !bridge) return false;
      await bridge.setTeacherMemory(parsed.data);
      setMemoryState(parsed.data);
      // La memoria entra al empezar una sesión: la siguiente pregunta ya la usa.
      session.current = null;
      return true;
    },
    [bridge],
  );

  /** Que proponga su plan antes de tocar nada (o que no): lo decides tú en la ficha. */
  const toggleGate = useCallback(() => {
    setFicha((current) => (current ? { ...current, gate: !current.gate } : current));
  }, []);

  const cancel = useCallback(() => {
    if (thinking) void bridge?.stopTeacher();
    forget();
    say([{ from: 'profesor', text: t.teacherLines.forgotten }]);
  }, [bridge, thinking, forget, say]);

  const confirm = useCallback(() => {
    if (!ficha) return;
    const result = fichaToInput(
      noClaude ? withoutClaude(state) : state,
      ficha,
      Date.now(),
      literalRequest(said),
    );
    if (!result.ok) {
      setReady(false);
      say([
        {
          from: 'profesor',
          text: t.teacherLines.cannotAdd(result.errors.join('; ')),
        },
      ]);
      return;
    }
    const title = `«${result.input.title}»`;
    if (ficha.destination === 'automatizacion' && ficha.repeat) {
      const id = `A${state.nextAutomationNumber}`;
      // El motor se queda solo con la ficha: sin fecha, dependencias ni arranque.
      send({ type: 'createAutomation', now: Date.now(), input: result.input, cron: ficha.repeat });
      forget();
      say([
        { from: 'profesor', text: t.teacherLines.automated(id, title, cronLabel(ficha.repeat)) },
      ]);
      return;
    }
    const id = `T${state.nextTaskNumber}`;
    send({ type: 'createTask', now: Date.now(), input: result.input });
    forget();
    const text =
      ficha.destination === 'baul'
        ? t.teacherLines.savedToIdeas(id, title)
        : ficha.destination === 'programada'
          ? t.teacherLines.scheduled(id, title, programadaLabel(ficha))
          : t.teacherLines.added(id, title);
    say([{ from: 'profesor', text }]);
  }, [ficha, said, state, noClaude, send, forget, say]);

  const ask = useCallback(
    async (text: string) => {
      if (!bridge || !config) return;
      const mine = ++turn.current;
      const canWork = !(noClaude && config.provider === 'claude');
      setThinking(true);
      setActivity(null);
      say([{ from: 'tu', text: text.trim() }]);
      setSaid((before) => [...before, text.trim()]);
      const saidNow = [...said, text.trim()];
      // Solo al empezar sesión: si sigue la de antes, ya lo sabe.
      const summary = session.current === null ? recap.current : null;
      recap.current = null;
      let raw: unknown;
      try {
        raw = await bridge.askTeacher({
          config,
          prompt: buildTeacherPrompt(
            noClaude ? withoutClaude(state) : state,
            text,
            ficha,
            new Date(),
            summary,
            canWork,
          ),
          sessionId: session.current,
        });
      } catch (error) {
        raw = {
          ok: false,
          answer: null,
          error: String(error),
          sessionId: null,
          usage: null,
          model: null,
        };
      }
      if (mine !== turn.current) return;
      setThinking(false);
      setActivity(null);
      const parsed = TeacherResultSchema.safeParse(raw);
      if (!parsed.success) {
        say([{ from: 'profesor', text: t.teacherLines.notUnderstood }]);
        return;
      }
      const result = parsed.data;
      if (result.sessionId) session.current = result.sessionId;
      setLastUsage(result.usage);
      if (result.usage)
        send({
          type: 'teacherUsage',
          now: Date.now(),
          id: crypto.randomUUID(),
          agent: teacherTitle(config) + ' · ' + config.provider,
          usage: result.usage,
        });
      const spent = result.usage
        ? result.usage.inputTokens + result.usage.outputTokens + result.usage.cachedTokens
        : null;
      const meta = [
        result.model,
        spent !== null ? `${formatTokens(spent)} tokens` : null,
        result.remembered.length > 0 ? t.teacherLines.remembered : null,
      ]
        .filter(Boolean)
        .join(' · ');
      if (!result.ok || !result.answer) {
        // Si la sesión falló, la siguiente vez se empieza de cero.
        session.current = null;
        say([
          {
            from: 'profesor',
            text: t.teacherLines.couldNotThink(result.error),
            meta,
          },
        ]);
        return;
      }
      const { answer } = result;
      lastReply.current = answer.reply;
      // Un turno que ya mueve demasiado contexto: el siguiente empieza sesión nueva con un resumen.
      const compacted = shouldCompact(result.usage);
      if (compacted) {
        session.current = null;
        recap.current = compactRecap(answer.ficha || ficha ? saidNow : [], answer.reply);
      }
      const memoryLines: TeacherLine[] =
        result.memoryFull.length > 0
          ? [{ from: 'profesor', text: t.teacherLines.memoryFull(result.memoryFull.join('», «')) }]
          : [];
      if (result.remembered.length > 0) loadMemory();
      const current = answer.ficha ?? ficha;
      if (canWork && answer.doItMyself && answer.ready && current) {
        // No merece alumno: lo hace él mismo, sin esperar a que confirmes la ficha.
        const words = literalRequest([...said, text.trim()]);
        const doer = {
          animal: config.animal,
          name: teacherTitle(config),
          model: config.model,
          effort: config.effort,
        };
        const own = fichaToInput(state, current, Date.now(), words, {
          doer,
          provider: config.provider,
        });
        if (own.ok) {
          const id = `T${state.nextTaskNumber}`;
          send({ type: 'createTask', now: Date.now(), input: own.input });
          forget();
          say([
            { from: 'profesor', text: answer.reply, markdown: true, meta },
            { from: 'profesor', text: t.teacherLines.doingItMyself(id, `«${own.input.title}»`) },
            ...memoryLines,
          ]);
          return;
        }
        // Si la ficha no vale, se queda como propuesta normal y te dice qué falta.
        setFicha(current);
        setReady(false);
        say([
          { from: 'profesor', text: answer.reply, markdown: true, meta },
          { from: 'profesor', text: t.teacherLines.cannotAdd(own.errors.join('; ')) },
          ...memoryLines,
        ]);
        return;
      }
      if (answer.ficha) setFicha(answer.ficha);
      // Sin ficha entre manos era charla: no forma parte de ninguna petición.
      else if (!ficha) setSaid([]);
      setReady(answer.ready && (answer.ficha ?? ficha) !== null);
      const shownMeta = compacted
        ? [meta, t.teacherLines.compacted].filter(Boolean).join(' · ')
        : meta;
      say([
        { from: 'profesor', text: answer.reply, markdown: true, meta: shownMeta },
        ...memoryLines,
      ]);
    },
    [bridge, config, state, noClaude, ficha, said, send, forget, say, loadMemory],
  );

  /**
   * /compact: la próxima pregunta empieza sesión nueva con un resumen, como
   * cuando se comprime sola (compaction.ts). Lo que escribas detrás va en el
   * resumen como aquello en lo que centrarse. false si no había nada que comprimir.
   */
  const compactNow = useCallback(
    (focus: string): boolean => {
      if (session.current === null) return false;
      session.current = null;
      const base = compactRecap(ficha ? said : [], lastReply.current ?? '');
      recap.current = focus ? `${base}\nOsel te pide que te centres en: ${focus}` : base;
      setLastUsage(null);
      return true;
    },
    [ficha, said],
  );

  return {
    available,
    compactNow,
    /** Si sigue una sesión del CLI abierta (si no, la próxima pregunta empieza una). */
    inSession: () => session.current !== null,
    lastUsage,
    mustHire,
    config,
    name: config ? animalName(config.animal) : null,
    setConfig,
    models,
    taken,
    memory,
    setMemory,
    ficha,
    /** Tus palabras literales para esta ficha, como le llegarán al alumno. */
    request: literalRequest(said),
    ready,
    thinking,
    activity,
    ask,
    confirm,
    cancel,
    toggleGate,
    forget,
    retired,
  };
}

export type Teacher = ReturnType<typeof useTeacher>;
