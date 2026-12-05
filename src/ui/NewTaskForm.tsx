import { useState, type FormEvent } from 'react';
import { validateNewTask } from '../core/engine';
import type { Classroom } from '../useClassroom';
import styles from './NewTaskForm.module.css';

type Start = 'ahora' | 'idea' | 'programada';

/** Formulario del profesor para escribir una tarea nueva en la pizarra. */
export function NewTaskForm({ classroom, onDone }: { classroom: Classroom; onDone: () => void }) {
  const { state, createTask } = classroom;
  const firstProvider = state.providers[0]?.id ?? '';

  const [title, setTitle] = useState('');
  const [providerId, setProviderId] = useState(firstProvider);
  const [assignedAgentId, setAssignedAgentId] = useState('');
  const [zone, setZone] = useState('');
  const [dependsOn, setDependsOn] = useState<string[]>([]);
  const [start, setStart] = useState<Start>('ahora');
  const [minutes, setMinutes] = useState(1);
  const [errors, setErrors] = useState<string[]>([]);

  const providerAgents = state.agents.filter((a) => a.providerId === providerId);
  const openTasks = state.tasks.filter((t) => t.status !== 'terminada');

  function toggleDependency(taskId: string) {
    setDependsOn((current) =>
      current.includes(taskId) ? current.filter((id) => id !== taskId) : [...current, taskId],
    );
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const input = {
      title,
      providerId,
      assignedAgentId: assignedAgentId === '' ? null : assignedAgentId,
      dependsOn,
      zone,
      start,
      scheduledAt: start === 'programada' ? Date.now() + minutes * 60_000 : null,
    };
    const result = validateNewTask(state, input);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    createTask(input);
    onDone();
  }

  return (
    <form className={styles.form} onSubmit={handleSubmit} aria-label="Nueva tarea">
      <label>
        Título
        <input
          name="titulo"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={120}
          required
        />
      </label>

      <label>
        IA
        <select
          name="ia"
          value={providerId}
          onChange={(e) => {
            setProviderId(e.target.value);
            setAssignedAgentId('');
          }}
        >
          {state.providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>

      <label>
        Alumno
        <select
          name="alumno"
          value={assignedAgentId}
          onChange={(e) => setAssignedAgentId(e.target.value)}
        >
          <option value="">El primero libre de esta IA</option>
          {providerAgents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.animal} {a.name}
            </option>
          ))}
        </select>
      </label>

      <label>
        Zona del proyecto
        <input
          name="zona"
          value={zone}
          onChange={(e) => setZone(e.target.value)}
          placeholder="p. ej. portada"
          maxLength={60}
          required
        />
      </label>

      <fieldset className={styles.wide}>
        <legend>Cuándo</legend>
        {(['ahora', 'idea', 'programada'] as const).map((option) => (
          <label key={option} className={styles.inline}>
            <input
              type="radio"
              name="cuando"
              value={option}
              checked={start === option}
              onChange={() => setStart(option)}
            />
            {option === 'ahora'
              ? 'Ya'
              : option === 'idea'
                ? 'Idea para más adelante'
                : 'Programada'}
          </label>
        ))}
        {start === 'programada' && (
          <label className={styles.inline}>
            dentro de
            <input
              type="number"
              min={1}
              max={1440}
              value={minutes}
              onChange={(e) => setMinutes(Math.max(1, Number(e.target.value) || 1))}
              className={styles.minutes}
            />
            min
          </label>
        )}
      </fieldset>

      {openTasks.length > 0 && (
        <fieldset className={styles.wide}>
          <legend>Depende de</legend>
          {openTasks.map((t) => (
            <label key={t.id} className={styles.inline}>
              <input
                type="checkbox"
                checked={dependsOn.includes(t.id)}
                onChange={() => toggleDependency(t.id)}
              />
              {t.id} {t.title}
            </label>
          ))}
        </fieldset>
      )}

      {errors.length > 0 && (
        <ul className={styles.errors} role="alert">
          {errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      )}

      <div className={styles.wide}>
        <button type="submit">Escribir en la pizarra</button>
      </div>
    </form>
  );
}
