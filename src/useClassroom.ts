import { useCallback, useEffect, useReducer, useState } from 'react';
import { createDemoClassroom } from './core/demo';
import { reducer } from './core/engine';
import type { ClassroomState } from './core/types';

/** Cada cuánto avanza el reloj de la clase. */
export const TICK_MS = 1000;

type HookAction = Parameters<typeof reducer>[1] | { type: 'reset'; now: number };

function hookReducer(state: ClassroomState, action: HookAction): ClassroomState {
  if (action.type === 'reset') return createDemoClassroom(action.now);
  return reducer(state, action);
}

/**
 * Une el motor puro con React: guarda el estado, avanza el reloj y ofrece las
 * acciones del profesor a los componentes.
 */
export function useClassroom() {
  const [state, send] = useReducer(hookReducer, undefined, () => createDemoClassroom(Date.now()));
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => send({ type: 'tick', now: Date.now() }), TICK_MS);
    return () => window.clearInterval(timer);
  }, [paused]);

  const createTask = useCallback(
    (input: unknown) => send({ type: 'createTask', now: Date.now(), input }),
    [],
  );
  const activateIdea = useCallback(
    (taskId: string) => send({ type: 'activateIdea', now: Date.now(), taskId }),
    [],
  );
  const approve = useCallback(
    (taskId: string) => send({ type: 'approve', now: Date.now(), taskId }),
    [],
  );
  const addProvider = useCallback(
    (name: string) => send({ type: 'addProvider', now: Date.now(), input: { name } }),
    [],
  );
  const reset = useCallback(() => send({ type: 'reset', now: Date.now() }), []);

  return {
    state,
    paused,
    setPaused,
    createTask,
    activateIdea,
    approve,
    addProvider,
    reset,
  };
}

export type Classroom = ReturnType<typeof useClassroom>;
