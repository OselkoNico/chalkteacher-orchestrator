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
    live.ts        ← lo que cuentan los alumnos reales y el encargo que reciben
  useClassroom.ts  ← une el motor con React, mueve el reloj y guarda el chat
  useRealAgents.ts ← lanza los alumnos reales y recoge lo que cuentan
  ui/              ← componentes y estilos (CSS Modules)
electron/
  main.ts          ← proceso principal: ventana, IPC y SQLite
  agents/          ← alumnos reales: CLI de Codex y Claude Code, git y worktrees
e2e/               ← pruebas de navegador (Playwright)
```

El motor es una función pura `reducer(estado, acción) → estado nuevo`. **El reparto lo hace este código, no un modelo**: así esperar no gasta llamadas ni tokens. Las reglas, recorriendo las tareas en orden de creación:

1. Si depende de una tarea que no está terminada → bloqueada.
2. Si otra tarea en marcha usa la misma zona del proyecto → bloqueada (las tareas de la misma zona van en secuencia).
3. Si tiene alumno asignado y está libre → la coge él. Si no tiene, la coge el primer alumno libre de su IA, en orden de pupitre.

## App de escritorio

`npm run app` abre Chalkteacher como app de Mac (Electron). El aula se guarda en SQLite, en la carpeta de datos de la app, y se recupera al reabrir. `npm run package` deja la app compilada en `out/`.

Medidas de seguridad de la ventana: sandbox, aislamiento de contexto y sin Node; la interfaz se sirve por `app://aula`, no por `file://`; no se abren ventanas nuevas ni se navega fuera; no se conceden permisos; el IPC tiene una lista cerrada de canales (aula, repositorio, CLI y alumnos reales), que solo acepta la propia interfaz y que validan todo con Zod; y los fusibles de Electron desactivan `RunAsNode`, `NODE_OPTIONS` y el inspector, y exigen cargar la app desde su `asar` con comprobación de integridad.

## Alumnos reales (fase 3)

Un alumno puede ser **simulado** o **real**. Los reales hacen sus tareas con el CLI oficial de su IA, en tu ordenador y con la sesión que ya tengas iniciada en ese CLI (tu suscripción). La app no lee, guarda ni toca credenciales: solo lanza el programa, como harías tú en la terminal.

| IA     | Cómo se lanza                                                                                                          | Qué puede hacer sin preguntar                                                               |
| ------ | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Codex  | `codex exec --json --sandbox workspace-write -c model_reasoning_effort=… -`                                            | Escribir dentro de la carpeta de la tarea. Sin red. Lo demás falla o lo pide al terminar.   |
| Claude | `claude -p --output-format stream-json --verbose --permission-mode acceptEdits --permission-prompts none --settings …` | Editar archivos, pasar las pruebas (`npm test`, `npm run`) y mirar git. Sin commit ni push. |

Cómo funciona una tarea real:

1. Eliges el repositorio en **Proyecto → Repositorio**.
2. En la sesión de un alumno de Codex o Claude, pulsas **Real** (con el alumno libre).
3. Cuando el profesor le da una tarea, la app crea un **worktree** (una copia del repositorio en otra carpeta, dentro de los datos de la app) con la rama de la tarea. Tu copia de trabajo no se toca y dos alumnos nunca se pisan.
4. El encargo va por la entrada estándar, nunca como argumento, y el CLI se lanza sin shell. Lo que cuenta se ve en vivo en su sesión.
5. Al terminar, la app junta los cambios reales (`git diff`) y los tokens que dice el CLI. La tarea pasa a **Revisar**, donde ves el resumen, los archivos con `+/−`, el diff completo y el consumo.
6. **Aprobar y confirmar** hace el commit en la rama de la tarea y quita su carpeta. La rama se queda para que la fusiones tú.
7. **Pedir cambios** devuelve la tarea al mismo alumno: sigue en su carpeta y en su misma sesión del CLI (`--resume` / `exec resume`) con lo que le pides. Si está ocupado, espera a que se libere. **Descartar** borra su carpeta y su rama sin tocar tu código.

### Avisos en el chat del profesor

Los permisos pendientes, las entregas para revisar, los fallos y los permisos denegados salen también en el chat del profesor como tarjetas pequeñas (`src/core/notices.ts`, `src/ui/NoticeCard.tsx`). Las pinta la app con el estado del aula: el modelo no las ve y no gastan tokens. Las de permiso llevan los mismos botones que **Revisar** (Aprobar, Denegar y Otra instrucción). Al responder, cada aviso se pliega en una línea; los que llegan seguidos, sin conversación entre medias, se juntan en la misma tarjeta. Desde otra vista, el retrato del profesor enseña cuántos avisos esperan.

El profesor solo recibe un resumen corto de cada tarea (unas 200 palabras, con los archivos y el informe del alumno recortado) cuando le preguntas por ella o tienes que decidir («¿cómo va?», «¿qué opinas de T3?»). Nunca el registro entero del alumno.

Si falla (sin sesión, sin cuota, se para a mano o pasa de 30 minutos), la tarea vuelve a ideas con el motivo y se puede reintentar. Si cierras la app con una tarea real en marcha, al reabrir vuelve a ideas en vez de relanzarse sola.

**Ojo:** sin `--bare`, Claude Code carga los hooks y servidores MCP que tenga el repositorio. Usa alumnos reales solo en repositorios tuyos.

### Permisos y lista negra

Lo decide la app con reglas fijas (`src/core/blacklist.ts`), no el modelo. Tres respuestas:

- **Prohibido, siempre** (ni se ofrece aprobarlo): `sudo`, `git push`/`commit`/`reset --hard`/cambiar o borrar ramas, publicar paquetes, instalar para todo el ordenador, borrar, mover o escribir fuera de su carpeta, tocar `.zshrc` u otros archivos tuyos, secretos (`.env`, `~/.ssh`, claves, el llavero, la sesión de las IAs), `.git` por dentro y los ganchos que se ejecutan al confirmar (`.husky`), conectarse a otras máquinas, cambiar la configuración del Mac y ejecutar algo descargado (`curl … | sh`). Se mira dentro de `&&`, `$(…)`, `bash -c "…"` y de los scripts de `package.json` (`npm run deploy` no esconde un `git push`).
- **Pregunta**: instalar cualquier cosa, descargar de internet, leer fuera de su carpeta, borrar carpetas enteras, arrancar un servidor o dejar procesos en segundo plano (para no chocar con tus puertos), cambiar un archivo que otra tarea en marcha ya está cambiando y pasarse del presupuesto de tokens de su tarea.
- **Libre**: lo demás, dentro de su carpeta.

La petición dice **qué quiere hacer en claro** («Instalar zod con npm»), **para qué** (en palabras del alumno) y, debajo, la orden exacta. Sale en su sesión, en su ficha de la pizarra y en el panel; **nunca en el chat del profesor**.

Cómo se aplica:

| IA     | Cómo se frena                                                                                                                                                                                                                                                                                                       |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude | Antes de cada herramienta, Claude Code llama al **guardia** de la app (`electron/agents/guard.ts`, un hook `PreToolUse` que solo escucha en 127.0.0.1 con una clave por tarea). Lo prohibido se niega; lo que pregunta **espera tu respuesta en vivo**, sin parar al alumno. Si el guardia no contesta, se bloquea. |
| Codex  | Su sandbox (sin red, solo escribe en su carpeta) y un **vigilante** que lee cada orden al empezar y para el CLI en el acto si es de la lista negra. Codex no se puede pausar a mitad: pide con la línea `PERMISO` al terminar su turno.                                                                             |

- Lo que apruebas al final de un turno **lo ejecuta la app**, exactamente esa orden y sin shell; luego el alumno sigue su sesión sin red. Aprobar `npm ci` ya no le abre la red para todo el turno.
- El vigilante también va detrás de Claude: si algo prohibido aparece y el guardia no lo negó, para el CLI.
- El commit al aprobar va con `--no-verify`, para que no se ejecuten ganchos que haya cambiado un alumno.
- **Trabajando en el propio Chalkteacher**: los alumnos cambian una copia en su carpeta, no la app que los vigila. Si una entrega toca la lista negra o los permisos, la revisión lo avisa en rojo.
- Presupuesto por turno, sin contar caché: 150 mil tokens («poco»), 500 mil («normal») y 1,5 M («mucho»). Con Claude se controla en vivo; Codex solo cuenta los tokens al final de cada turno.

#### Niveles y reglas

Encima de la lista negra (que manda siempre), cada proyecto tiene un **nivel de permisos**, en la pestaña Proyecto (`src/core/policy.ts`):

| Nivel               | Qué aprueba solo                                                                                                                   |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Estricto            | Nada: te pregunta todo lo que tenga riesgo, aunque tengas reglas.                                                                  |
| Smart (por defecto) | Lo de poco riesgo (instalar lo que el proyecto ya pide: `npm ci`, `pnpm install` a secas; `git fetch`) y lo que cubren tus reglas. |
| Confiado            | Casi todo. Sigue preguntando borrar carpetas, órdenes encadenadas, cambiar un archivo de otra tarea y pasarse del presupuesto.     |

- **Reglas propuestas**: si apruebas lo mismo dos veces (por ejemplo, instalar paquetes con npm, o leer en una misma carpeta de fuera), en Revisar sale «Te propongo una regla» con **Crear regla** o **Seguir preguntando** (y ya no se vuelve a proponer). Las reglas se ven y se quitan en Proyecto.
- Qué cubre una regla: instalar con un gestor (`instalar:npm`), una máquina de internet (`red:github.com`), un subcomando de git, una carpeta para leer (y las de dentro; nunca `/` ni tu carpeta personal entera) o una orden exacta (borrar, servidores).
- Una regla nunca cubre una orden compuesta (`&&`, `;`, tuberías, `$(…)`, redirecciones, variables, `bash -c`), para que no se cuele nada pegado detrás. Pisar a otra tarea y el presupuesto no admiten reglas.
- Lo que se aprueba solo queda en el historial con el motivo («nivel Smart» o «tu regla …»).

### Probarlo en tu Mac

```bash
git checkout claude/fase-3-alumnos-reales && npm install
codex --version && claude --version   # los dos instalados y con la sesión iniciada
mkdir -p ~/tmp/aula-prueba && cd ~/tmp/aula-prueba && git init && echo "export const saludo = 'hola';" > saludo.ts && git add -A && git commit -m inicio
cd - && npm run app
```

Elige `~/tmp/aula-prueba` como repositorio, haz real a Pingüino (Codex) y pide al profesor una tarea para Codex, por ejemplo «nueva tarea: que saludo.ts diga hola, Osel». Para probar Claude Code, haz real a Zorro cuando termine su tarea simulada.

## El profesor real

En la app de escritorio eres **el director de la escuela** y **cada proyecto tiene su profesor**. Al elegir un proyecto sin profesor, lo contratas: eliges su animal (todos dibujados a tiza; nunca uno de los alumnos), la IA con la que piensa (Claude Code o Codex), el modelo de la lista de esa IA y el esfuerzo. Por defecto se propone Claude con Opus y esfuerzo medio, porque el profesor planifica y los alumnos ejecutan con modelos más baratos. Su animal, su IA, su modelo y su esfuerzo se cambian con la **rueda de ajustes** de su recuadro en la barra lateral (solo se ofrecen los animales libres: ni alumnos ni profesores de otros proyectos; cambiar de animal empieza el chat de nuevo y la memoria se queda); sin profesor, el recuadro es un cartel de «Se busca profesor».

El proyecto va en el mismo recuadro, bajo una línea. **Trasladar al profesor** (al pasar el ratón: «Cambiar de proyecto») lo lleva a otra carpeta: solo si no hay tareas en marcha ni por revisar (si las hay, dice cuáles). La pizarra y la memoria del proyecto que deja se guardan y vuelven cuando regresas; en el nuevo se carga su memoria y el chat empieza de nuevo. Si el proyecto nuevo ya tiene profesor, te encuentras con ese.

La lista de modelos sale de lo que ya saben los CLI: en Codex, `~/.codex/models_cache.json` (los que enseña su selector); en Claude Code, sus alias (`opus`, `sonnet`, `haiku`) y los extra de tu cuenta en `~/.claude.json`. Solo se leen nombres, nunca credenciales.

**Memoria del profesor.** Dos capas pequeñas, con tope porque se pagan en cada sesión: cómo trabajas tú (vale para todos los proyectos, 1.500 caracteres) y lo que sabe de este proyecto (2.500). Las guarda la app en SQLite, no la IA: cambiar de IA o de modelo no las pierde. Entran como foto fija al empezar cada conversación (así la caché del prompt sigue valiendo). El profesor apunta solo lo que le pides recordar o dejas claro; si no cabe, avisa y no borra nada. Se ordenan a mano en los mismos ajustes. Los alumnos no la reciben.

Con un repositorio elegido, el profesor lo lee y prepara contigo la ficha de cada tarea (qué hacer, archivos o zona, límites, esfuerzo, criterio de terminado y quién la hace). Cada ficha lleva destino: la **pizarra** (empieza en cuanto haya alguien libre), el **baúl de ideas** o **programada** con fecha y hora. El profesor te lo pregunta o lo propone, y la ficha solo se guarda cuando pulsas su botón («Apuntar en la pizarra», «Guardar en el baúl de ideas» o «Programar…») o dices «sí».

| IA     | Cómo se lanza                                                                                                                                                    |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude | `claude -p --model … --effort … --tools Read,Glob,Grep --permission-mode dontAsk --strict-mcp-config --disable-slash-commands --system-prompt … --json-schema …` |
| Codex  | `codex exec --sandbox read-only -m … -c model_reasoning_effort=… --output-schema … -`                                                                            |

- **Solo lectura**: no edita, no ejecuta órdenes con efectos y no carga MCP. Nunca necesita pedir permiso, así que el chat no se llena de avisos.
- **Ahorro de tokens**: «¿cómo va?», «aprueba T1», «activa T4» y «¿qué archivos tocan?» los contesta el código, sin modelo. Cada ficha sigue la misma sesión del CLI (`--resume`), así no relee el repositorio en cada mensaje. La confirmación la hace la app, no el modelo. Cada respuesta enseña el modelo y los tokens gastados.
- **Validado**: contesta en JSON con un esquema fijo; la app lo valida con Zod y el motor vuelve a validar la tarea antes de apuntarla.
- En el navegador (`npm run dev`) sigue el profesor simulado.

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

## Hoja de ruta

Ya hecho: maqueta del aula con agentes falsos, guardado en SQLite, alumnos reales de Codex y Claude Code con worktrees, diffs y consumo, profesor real que lee el repositorio y prepara las fichas contigo, y archivos en el centro con diff y vista dividida.

Lo que falta, en orden de prioridad (se hace en este orden):

1. **Permisos.** Una lista negra que nada pueda saltarse. Que los alumnos pidan permiso antes de instalar cualquier cosa, con aprobar o denegar en la app y fuera del chat del profesor. Niveles de permiso con modo smart. Y que la app proponga reglas a partir de lo que vas aprobando.
2. ✓ **Avisos de los alumnos en el chat del profesor, como tarjetas.** Los permisos y los «terminado» salen como tarjetas pequeñas que pinta la app, sin pasar por el modelo. Al responder, la tarjeta se pliega en una línea, y las que llegan juntas se agrupan en una. El profesor solo lee un resumen corto de cada tarea cuando hace falta, nunca el registro entero del alumno. En «Revisar», «Pedir cambios» devuelve la tarea al mismo alumno, con su carpeta y su contexto, y «Descartar» borra su carpeta sin tocar tu código.
3. **Consumo y límites por IA.** A la vista, como en Orca: el uso del límite de 5 horas de cada IA, y al pulsarlo se despliega el semanal. El consumo total de los alumnos, que ahora está abajo en la barra lateral, pasa a los Ajustes globales: cada tarea ya dice lo que ha gastado. Y coste y tokens por alumno en vivo.
4. **Historial y reanudar sesiones.** Memoria editable con tope de tamaño.
5. **Aulas por proyecto.** Máximo 3 profesores en la barra lateral. «De vacaciones» pone el proyecto en pausa; «jubilar» elimina al profesor con todo lo suyo. Memoria del profesor en dos capas, y aviso al cambiar su IA.
6. **Chat o terminal por agente.** Puertas de decisión.
7. **Checkpoints para deshacer.** Notas por línea en los diffs.
8. **Ver puertos, actualizar los CLI de IA y mantener el ordenador despierto.**
9. **Automatizaciones y cron.**
10. **Navegador integrado con selección de zonas.**
11. **Skills con carga progresiva**, compresión de contexto del profesor, personalidad en Ajustes, dictado por voz, saludo al «director» al abrir y conectar un repositorio de GitHub.

Más adelante: computer use, hibernar alumnos inactivos, scripts que encadenan herramientas, GitHub, Linear y Jira, bots de Slack y Telegram, app móvil, ejecución remota, plugins y varias claves por proveedor.
