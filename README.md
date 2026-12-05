# Chalkteacher

Orquestador de agentes de IA para escritorio, con la metáfora de un aula:

La pantalla se reparte como en Orca o Hermes:

- **Barra lateral.** El profesor (Profesor Búho, la mascota orquestadora) va siempre el primero, con la pizarra y los mandos de la clase. Debajo, los alumnos (Claude, Codex…), cada uno en su pupitre fijo, que nunca se reordena, con un punto que dice si trabaja o está libre.
- **Centro, lo principal.** El chat con el profesor. Las tareas se preparan hablando con él: escribe «nueva tarea» y te pregunta el título, qué hay que hacer, cuándo está terminada y quién la hace. Al pulsar un alumno ves, en solo lectura, lo que está haciendo: lo que dice, las herramientas que usa y los archivos que edita (en la maqueta es simulado). La pizarra, con una sección por IA, también se abre aquí.
- **Panel del proyecto**, estrecho y ocultable: archivos tocados, tareas en marcha, revisiones con su botón «Aprobar» y el historial de toda la clase. En el chat solo hay conversación: los avisos van aquí y a la pizarra.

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

| Tarea | Qué pasa                                                                                        |
| ----- | ----------------------------------------------------------------------------------------------- |
| T1    | El profesor se la asigna directamente a Tortuga (Codex).                                        |
| T2    | Va a la sección de Claude y la coge el primero libre (Zorro). Avanza **a la vez** que T1.       |
| T3    | Depende de T1: queda **bloqueada** y no despierta a nadie hasta que apruebas T1.                |
| T4    | Es una **idea**: no arranca hasta que pulsas «Activar» en la pizarra o se lo pides al profesor. |
| T5    | Está **programada** para dentro de 20 segundos; entonces pasa a «lista» y la coge un alumno.    |

Cuando un alumno termina, la tarea pasa a **En revisión** y espera a que pulses «Aprobar». En cada pupitre verás cuántas veces se ha despertado a ese alumno: esperar no suma nada.

Estados de una tarea: idea, programada, lista, en marcha, bloqueada, en revisión y terminada.

## Cómo está organizado

```
src/
  core/            ← el motor, sin React. Aquí está toda la lógica.
    types.ts       ← tipos y esquemas de Zod (validan lo que entra)
    engine.ts      ← el reparto: quién coge qué y por qué algo espera
    demo.ts        ← el aula de ejemplo
    teacherBot.ts  ← el profesor simulado del chat: prepara tareas conversando y pasa las órdenes al motor
    transcript.ts  ← la transcripción simulada de cada alumno
    *.test.ts      ← pruebas del motor y del profesor (Vitest)
  useClassroom.ts  ← une el motor con React, mueve el reloj y guarda el chat
  ui/              ← componentes y estilos (CSS Modules)
e2e/               ← pruebas de navegador (Playwright)
```

El motor es una función pura `reducer(estado, acción) → estado nuevo`. **El reparto lo hace este código, no un modelo**: así esperar no gasta llamadas ni tokens. Las reglas, recorriendo las tareas en orden de creación:

1. Si depende de una tarea que no está terminada → bloqueada.
2. Si otra tarea en marcha usa la misma zona del proyecto → bloqueada (las tareas de la misma zona van en secuencia).
3. Si tiene alumno asignado y está libre → la coge él. Si no tiene, la coge el primer alumno libre de su IA, en orden de pupitre.

## App de escritorio

`npm run app` abre Chalkteacher como app de Mac (Electron). El aula se guarda en SQLite, en la carpeta de datos de la app, y se recupera al reabrir. `npm run package` deja la app compilada en `out/`.

Medidas de seguridad de la ventana: sandbox, aislamiento de contexto y sin Node; la interfaz se sirve por `app://aula`, no por `file://`; no se abren ventanas nuevas ni se navega fuera; no se conceden permisos; el IPC tiene solo dos canales (cargar y guardar), que solo acepta la propia interfaz y que validan todo con Zod; y los fusibles de Electron desactivan `RunAsNode`, `NODE_OPTIONS` y el inspector, y exigen cargar la app desde su `asar` con comprobación de integridad.

## Comandos

| Comando            | Qué hace                                                                |
| ------------------ | ----------------------------------------------------------------------- |
| `npm run dev`      | Arranca la demo                                                         |
| `npm test`         | Pruebas del motor                                                       |
| `npm run test:e2e` | Pruebas de navegador (`npx playwright install chromium` la primera vez) |
| `npm run app`      | Abre la app de escritorio                                               |
| `npm run test:app` | Compila la app y prueba el guardado en SQLite al cerrar y reabrir       |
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
