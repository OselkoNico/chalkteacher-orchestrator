import { useCallback, useEffect, useRef, useState, type Dispatch } from 'react';
import type { Action } from './core/engine';
import { formatTokens } from './core/live';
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
  type Ficha,
  type TeacherConfig,
  type TeacherMemory,
  type TeacherModels,
} from './core/teacherBrain';
import type { ClassroomState } from './core/types';
import { literalRequest } from './core/odd';
import { desktopBridge } from './desktop';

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
    text: `¡Gracias por contratarme, director! Soy el ${teacherTitle(config)}. Cuéntame qué quieres hacer en el proyecto y preparamos juntos la ficha de la tarea.`,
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
        parsed.data.effort === config.effort;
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

  const cancel = useCallback(() => {
    if (thinking) void bridge?.stopTeacher();
    forget();
    say([{ from: 'profesor', text: 'Vale, olvidamos esa tarea.' }]);
  }, [bridge, thinking, forget, say]);

  const confirm = useCallback(() => {
    if (!ficha) return;
    const result = fichaToInput(state, ficha, Date.now(), literalRequest(said));
    if (!result.ok) {
      setReady(false);
      say([
        {
          from: 'profesor',
          text: `Todavía no puedo apuntarla: ${result.errors.join('; ')}. Dime qué cambiamos.`,
        },
      ]);
      return;
    }
    const id = `T${state.nextTaskNumber}`;
    send({ type: 'createTask', now: Date.now(), input: result.input });
    forget();
    const title = `«${result.input.title}»`;
    const text =
      ficha.destination === 'baul'
        ? `Guardada en el baúl de ideas como ${id}: ${title}. Arrancará cuando la actives.`
        : ficha.destination === 'programada'
          ? `Programada como ${id}: ${title}. Pasará a la pizarra ${programadaLabel(ficha)}.`
          : `Apuntada en la pizarra como ${id}: ${title}. En cuanto haya alguien libre, empieza.`;
    say([{ from: 'profesor', text }]);
  }, [ficha, said, state, send, forget, say]);

  const ask = useCallback(
    async (text: string) => {
      if (!bridge || !config) return;
      const mine = ++turn.current;
      setThinking(true);
      setActivity(null);
      say([{ from: 'tu', text: text.trim() }]);
      setSaid((before) => [...before, text.trim()]);
      let raw: unknown;
      try {
        raw = await bridge.askTeacher({
          config,
          prompt: buildTeacherPrompt(state, text, ficha),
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
        say([
          { from: 'profesor', text: 'No he entendido la respuesta de mi agente. Prueba otra vez.' },
        ]);
        return;
      }
      const result = parsed.data;
      if (result.sessionId) session.current = result.sessionId;
      const spent = result.usage
        ? result.usage.inputTokens + result.usage.outputTokens + result.usage.cachedTokens
        : null;
      const meta = [
        result.model,
        spent !== null ? `${formatTokens(spent)} tokens` : null,
        result.remembered.length > 0 ? 'lo apunto en mi memoria' : null,
      ]
        .filter(Boolean)
        .join(' · ');
      if (!result.ok || !result.answer) {
        // Si la sesión falló, la siguiente vez se empieza de cero.
        session.current = null;
        say([
          {
            from: 'profesor',
            text: `No he podido pensarlo: ${result.error ?? 'error desconocido'}`,
            meta,
          },
        ]);
        return;
      }
      const { answer } = result;
      if (answer.ficha) setFicha(answer.ficha);
      // Sin ficha entre manos era charla: no forma parte de ninguna petición.
      else if (!ficha) setSaid([]);
      setReady(answer.ready && (answer.ficha ?? ficha) !== null);
      const lines: TeacherLine[] = [{ from: 'profesor', text: answer.reply, markdown: true, meta }];
      if (result.memoryFull.length > 0) {
        lines.push({
          from: 'profesor',
          text: `Mi memoria está llena y no he podido guardar «${result.memoryFull.join('», «')}». Ordénala en los ajustes del profesor (la rueda de su recuadro).`,
        });
      }
      if (result.remembered.length > 0) loadMemory();
      say(lines);
    },
    [bridge, config, state, ficha, say, loadMemory],
  );

  return {
    available,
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
    forget,
  };
}

export type Teacher = ReturnType<typeof useTeacher>;
