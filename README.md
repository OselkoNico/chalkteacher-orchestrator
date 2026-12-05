# Chalkteacher

Orquestador de agentes de IA para escritorio, con la metáfora de un aula:

La pantalla tiene tres columnas:

- **A la izquierda, los agentes.** El profesor (Profesor Búho, la mascota orquestadora) va siempre el primero. Debajo, los alumnos (Claude, Codex…), cada uno en su pupitre fijo, que nunca se reordena. Al pulsar un alumno, el panel derecho enseña solo su trabajo.
- **En el centro, el chat con el profesor**, o la pizarra en su pestaña. La pizarra es el tablero de tareas, con una sección por IA. El profesor de la demo es simulado y entiende «¿Cómo va?», «Nueva tarea: … para Codex en login», «Aprueba T1», «Activa T4» y «¿Qué archivos tocan?». En el chat solo hay conversación: las revisiones están en la pizarra y en el panel derecho.
- **A la derecha, el proyecto**: los archivos que tocan los alumnos, lo que está en marcha, lo que espera tu revisión (con su botón «Aprobar») y la actividad.

> Fase 1: **maqueta en el navegador con agentes falsos**. Todavía no se conecta a ninguna IA real.

![El aula](docs/aula.png)
![La pizarra](docs/pizarra.png)

## Cómo arrancarla

Necesitas Node.js 24 LTS (con `nvm use` se coge del archivo `.nvmrc`).

```bash
npm ci
npm run dev
```

Abre <http://127.0.0.1:5174>. La demo solo escucha en tu ordenador.

## Qué enseña la demo

| Tarea | Qué pasa                                                                                     |
| ----- | -------------------------------------------------------------------------------------------- |
| T1    | El profesor se la asigna directamente a Tortuga (Codex).                                     |
| T2    | Va a la sección de Claude y la coge el primero libre (Zorro). Avanza **a la vez** que T1.    |
| T3    | Depende de T1: queda **bloqueada** y no despierta a nadie hasta que apruebas T1.             |
| T4    | Es una **idea**: no arranca hasta que pulsas «Activar» en la pizarra.                        |
| T5    | Está **programada** para dentro de 20 segundos; entonces pasa a «lista» y la coge un alumno. |

Cuando un alumno termina, la tarea pasa a **En revisión** y espera a que pulses «Aprobar». En cada pupitre verás cuántas veces se ha despertado a ese alumno: esperar no suma nada.

Estados de una tarea: idea, programada, lista, en marcha, bloqueada, en revisión y terminada.

## Cómo está organizado

```
src/
  core/            ← el motor, sin React. Aquí está toda la lógica.
    types.ts       ← tipos y esquemas de Zod (validan lo que entra)
    engine.ts      ← el reparto: quién coge qué y por qué algo espera
    demo.ts        ← el aula de ejemplo
    teacherBot.ts  ← el profesor simulado del chat: entiende órdenes y se las pasa al motor
    *.test.ts      ← pruebas del motor y del profesor (Vitest)
  useClassroom.ts  ← une el motor con React, mueve el reloj y guarda el chat
  ui/              ← componentes y estilos (CSS Modules)
e2e/               ← pruebas de navegador (Playwright)
```

El motor es una función pura `reducer(estado, acción) → estado nuevo`. **El reparto lo hace este código, no un modelo**: así esperar no gasta llamadas ni tokens. Las reglas, recorriendo las tareas en orden de creación:

1. Si depende de una tarea que no está terminada → bloqueada.
2. Si otra tarea en marcha usa la misma zona del proyecto → bloqueada (las tareas de la misma zona van en secuencia).
3. Si tiene alumno asignado y está libre → la coge él. Si no tiene, la coge el primer alumno libre de su IA, en orden de pupitre.

## Comandos

| Comando            | Qué hace                                                                |
| ------------------ | ----------------------------------------------------------------------- |
| `npm run dev`      | Arranca la demo                                                         |
| `npm test`         | Pruebas del motor                                                       |
| `npm run test:e2e` | Pruebas de navegador (`npx playwright install chromium` la primera vez) |
| `npm run check`    | Tipos, lint, formato y pruebas, como en la CI                           |

## Seguridad

- TypeScript estricto y validación con Zod de todo lo que entra al motor.
- Sin HTML crudo (`dangerouslySetInnerHTML` está prohibido por ESLint).
- La versión compilada lleva una CSP que no deja cargar nada de fuera ni conectarse a ningún sitio.
- El servidor de desarrollo solo escucha en `127.0.0.1`.
- Dependencias con versión exacta, `npm audit` en la CI, Dependabot y acciones de GitHub fijadas por commit.

## Próximas fases

1. ~~Maqueta del aula y la pizarra con agentes falsos.~~
2. Guardar tareas en SQLite, recuperar el estado al reabrir y probar permisos.
3. Conectar Claude Code y Codex en un repositorio de prueba.
4. Aislamiento, revisión de diffs y medición de consumo.
5. Empaquetar con Electron + Forge para macOS (con xterm.js + node-pty, WebContentsView y powerSaveBlocker).
