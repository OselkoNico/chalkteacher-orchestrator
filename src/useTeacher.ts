import { useCallback, useEffect, useRef, useState, type Dispatch } from 'react';
import type { Action } from './core/engine';
import { formatTokens } from './core/live';
import {
  buildTeacherPrompt,
  fichaToInput,
  TeacherActivitySchema,
  TeacherConfigSchema,
  TeacherResultSchema,
  type Ficha,
  type TeacherConfig,
} from './core/teacherBrain';
import type { ClassroomState } from './core/types';
import { desktopBridge } from './desktop';

/** Un mensaje del chat tal como lo añade el profesor real. */
export interface TeacherLine {
  from: 'tu' | 'profesor';
  text: string;
  markdown?: boolean;
  /** «opus · 12 mil tokens»: con qué pensó y cuánto gastó ese turno. */
  meta?: string;
}

/**
 * El Profesor Búho real, en la ventana. Solo existe en la app de escritorio y
 * con un repositorio elegido; si no, el chat sigue con el profesor simulado.
 * El modelo solo propone la ficha: apuntarla en la pizarra lo hace este código
 * cuando Osel la confirma, validándola otra vez con el motor.
 */
export function useTeacher(
  state: ClassroomState,
  send: Dispatch<Action>,
  repo: string | null,
  say: (lines: TeacherLine[]) => void,
) {
  const bridge = desktopBridge();
  /** El profesor contratado. null: aún no has contratado a ninguno (o estás en el navegador). */
  const [config, setConfigState] = useState<TeacherConfig | null>(null);
  /** Ya se sabe si hay profesor contratado (la primera lectura ha llegado). */
  const [known, setKnown] = useState(false);
  /** Estás eligiendo profesor otra vez (contratar a otro). */
  const [hiring, setHiring] = useState(false);
  const [ficha, setFicha] = useState<Ficha | null>(null);
  const [ready, setReady] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [activity, setActivity] = useState<string | null>(null);
  /** La sesión del CLI de esta ficha: así no relee el repositorio en cada mensaje. */
  const session = useRef<string | null>(null);
  /** Cada turno lleva un número: la respuesta de uno cancelado se descarta. */
  const turn = useRef(0);

  useEffect(() => {
    if (!bridge) return;
    bridge
      .getTeacherConfig()
      .then(
        (saved) => {
          const parsed = TeacherConfigSchema.safeParse(saved);
          if (parsed.success) setConfigState(parsed.data);
        },
        (error: unknown) => console.error('No se pudo leer el profesor contratado', error),
      )
      .finally(() => setKnown(true));
    return bridge.onTeacherActivity((message) => {
      const parsed = TeacherActivitySchema.safeParse(message);
      if (parsed.success) setActivity(parsed.data.text);
    });
  }, [bridge]);

  /** Hay que contratar profesor: en la app, sin ninguno contratado o eligiendo otro. */
  const mustHire = bridge !== undefined && known && (config === null || hiring);
  const available = bridge !== undefined && repo !== null && config !== null && !mustHire;

  const setConfig = useCallback(
    (next: TeacherConfig) => {
      const parsed = TeacherConfigSchema.safeParse(next);
      if (!parsed.success || !bridge) return;
      const hired = config === null || hiring || parsed.data.animal !== config.animal;
      setConfigState(parsed.data);
      setHiring(false);
      if (hired) {
        say([
          {
            from: 'profesor',
            text: `¡Gracias por contratarme, director! Soy el Profesor ${parsed.data.name}. Cuéntame qué quieres hacer en el proyecto y preparamos juntos la ficha de la tarea.`,
          },
        ]);
      }
      // Otra IA u otro modelo no puede seguir la sesión anterior; la ficha se conserva.
      session.current = null;
      bridge.setTeacherConfig(parsed.data).catch((error: unknown) => {
        console.error('No se pudo guardar el agente del profesor', error);
      });
    },
    [bridge, config, hiring, say],
  );

  const forget = useCallback(() => {
    turn.current += 1;
    session.current = null;
    setFicha(null);
    setReady(false);
    setThinking(false);
    setActivity(null);
  }, []);

  const cancel = useCallback(() => {
    if (thinking) void bridge?.stopTeacher();
    forget();
    say([{ from: 'profesor', text: 'Vale, olvidamos esa tarea.' }]);
  }, [bridge, thinking, forget, say]);

  const confirm = useCallback(() => {
    if (!ficha) return;
    const result = fichaToInput(state, ficha);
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
    say([
      {
        from: 'profesor',
        text: `Apuntada en la pizarra como ${id}: «${result.input.title}». En cuanto haya alguien libre, empieza.`,
      },
    ]);
  }, [ficha, state, send, forget, say]);

  const ask = useCallback(
    async (text: string) => {
      if (!bridge || !config) return;
      const mine = ++turn.current;
      setThinking(true);
      setActivity(null);
      say([{ from: 'tu', text: text.trim() }]);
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
      const meta = [result.model, spent !== null ? `${formatTokens(spent)} tokens` : null]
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
      setReady(answer.ready && (answer.ficha ?? ficha) !== null);
      say([{ from: 'profesor', text: answer.reply, markdown: true, meta }]);
    },
    [bridge, config, state, ficha, say],
  );

  return {
    available,
    mustHire,
    hiring,
    /** Vuelve a la pantalla de contratar (o la cierra si ya hay profesor). */
    setHiring,
    config,
    setConfig,
    ficha,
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
