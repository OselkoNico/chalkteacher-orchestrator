# Chalkteacher

Orquestador de agentes de IA para escritorio, con la metáfora de un aula:

La pantalla se reparte en tres zonas:

- **Barra lateral.** El profesor (Profesor Búho, la mascota orquestadora) va siempre el primero, con la pizarra y los mandos de la clase. Debajo, los alumnos (Claude, Codex…), cada uno en su pupitre fijo, que nunca se reordena, con un punto que dice si trabaja o está libre.
- **Centro, lo principal.** El chat con el profesor. Las tareas se preparan hablando con él: le cuentas qué quieres y prepara contigo la ficha (qué hay que hacer, cuándo está terminada y quién la hace). Al pulsar un alumno ves, en solo lectura, lo que está haciendo su CLI: lo que dice, las herramientas que usa y los archivos que edita. La pizarra, con una sección por IA, también se abre aquí.
- **Panel del proyecto**, estrecho y ocultable: archivos tocados, tareas en marcha, revisiones con su botón «Aprobar» y el historial de toda la clase. En el chat solo hay conversación: los avisos van aquí y a la pizarra.

Todo es real: los alumnos trabajan con los CLI oficiales de Claude Code y Codex, y el profesor piensa con el que elijas. No hay modo demo.

## Cómo se ve

| El aula                                                       | La pizarra                                                    | Ajustes de la escuela                                            |
| ------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------- |
| ![El aula, con el chat del profesor](docs/capturas/aula.webp) | ![La pizarra, una sección por IA](docs/capturas/pizarra.webp) | ![Ajustes: límites de uso y consumo](docs/capturas/ajustes.webp) |

Las capturas enseñan siempre el estado actual: cada PR que cambia algo visible las sustituye en `docs/capturas/`, sin acumular versiones viejas.

## Cómo arrancarla

Necesitas Node.js 24 LTS (con `nvm use` se coge del archivo `.nvmrc`).

```bash
npm ci
npm run app
```

Necesitas también los CLI de [Codex](https://github.com/openai/codex) y [Claude Code](https://docs.anthropic.com/claude-code) instalados y con la sesión iniciada. La app arranca con el aula vacía: eliges el proyecto en la barra lateral, contratas a su profesor y le cuentas qué quieres hacer.

`npm run dev` abre solo la interfaz en el navegador; sin la app de escritorio no hay CLI que lanzar, así que únicamente explica cómo abrirla.

## Cómo se reparte el trabajo

Dos tareas independientes avanzan **a la vez**; una que depende de otra queda **bloqueada** y no despierta a nadie hasta que apruebas la primera; una **idea** espera en el baúl hasta que la activas; y una **programada** pasa a la pizarra a su hora o cuando termina la tarea a la que espera. Cuando un alumno entrega, la tarea pasa a **En revisión** y espera a que la apruebes.

Estados de una tarea: idea, programada, lista, en marcha, bloqueada, en revisión y terminada.

## Cómo está organizado

```
src/
  core/            ← el motor, sin React. Aquí está toda la lógica.
    types.ts       ← tipos y esquemas de Zod (validan lo que entra)
    engine.ts      ← el reparto: quién coge qué y por qué algo espera
    classroom.ts   ← el aula vacía con la que arranca la app
    teacherBrain.ts ← el profesor: su encargo, sus fichas y lo que se valida
    localCommands.ts ← lo que el chat contesta con código, sin gastar tokens
    live.ts        ← lo que cuentan los alumnos y el encargo que reciben
    legacy.ts      ← limpia las aulas guardadas cuando había modo demo
    fixtures/      ← datos de prueba para los tests (nunca llegan a la app)
    *.test.ts      ← pruebas del motor y del profesor (Vitest)
  useClassroom.ts  ← une el motor con React, mueve el reloj y guarda el chat
  useRealAgents.ts ← lanza el CLI de cada alumno y recoge lo que cuenta
  ui/              ← componentes y estilos (CSS Modules)
electron/
  main.ts          ← proceso principal: ventana, IPC y SQLite
  agents/          ← los alumnos: CLI de Codex y Claude Code, git y worktrees
e2e/               ← pruebas de navegador (Playwright)
  fixtures/bridge.ts ← un puente de escritorio de mentira, solo para las pruebas
```

**Los alumnos falsos solo existen en las pruebas**, para que corran sin gastar tokens: los tests de `electron/agents/` usan CLI de mentira (`electron/agents/fixtures/`), los del motor un aula de prueba (`src/core/fixtures/`) y los de navegador inyectan el puente de `e2e/fixtures/bridge.ts` antes de cargar la página. Ninguno se puede activar desde la app.

El motor es una función pura `reducer(estado, acción) → estado nuevo`. **El reparto lo hace este código, no un modelo**: así esperar no gasta llamadas ni tokens. Las reglas, recorriendo las tareas en orden de creación:

1. Si depende de una tarea que no está terminada → bloqueada.
2. Si otra tarea en marcha usa la misma zona del proyecto → bloqueada (las tareas de la misma zona van en secuencia).
3. Si tiene alumno asignado y está libre → la coge él. Si no tiene, la coge el primer alumno libre de su IA, en orden de pupitre.

## App de escritorio

`npm run app` abre Chalkteacher como app de Mac (Electron). El aula se guarda en SQLite, en la carpeta de datos de la app, y se recupera al reabrir. `npm run package` deja la app compilada en `out/`.

Medidas de seguridad de la ventana: sandbox, aislamiento de contexto y sin Node; la interfaz se sirve por `app://aula`, no por `file://`; no se abren ventanas nuevas ni se navega fuera; no se conceden permisos; el IPC tiene una lista cerrada de canales (aula, repositorio, CLI y alumnos reales), que solo acepta la propia interfaz y que validan todo con Zod; y los fusibles de Electron desactivan `RunAsNode`, `NODE_OPTIONS` y el inspector, y exigen cargar la app desde su `asar` con comprobación de integridad.

## Los alumnos

Los alumnos hacen sus tareas con el CLI oficial de su IA, en tu ordenador y con la sesión que ya tengas iniciada en ese CLI (tu suscripción). La app no lee, guarda ni toca credenciales: solo lanza el programa, como harías tú en la terminal.

| IA     | Cómo se lanza                                                                                                          | Qué puede hacer sin preguntar                                                               |
| ------ | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Codex  | `codex exec --json --sandbox workspace-write -c model_reasoning_effort=… -`                                            | Escribir dentro de la carpeta de la tarea. Sin red. Lo demás falla o lo pide al terminar.   |
| Claude | `claude -p --output-format stream-json --verbose --permission-mode acceptEdits --permission-prompts none --settings …` | Editar archivos, pasar las pruebas (`npm test`, `npm run`) y mirar git. Sin commit ni push. |

Cómo funciona una tarea:

1. Eliges el repositorio con **Elegir proyecto…**, en la barra lateral.
2. Cuando el profesor le da una tarea, la app crea un **worktree** (una copia del repositorio en otra carpeta, dentro de los datos de la app) con la rama de la tarea. Tu copia de trabajo no se toca y dos alumnos nunca se pisan.
3. El encargo va por la entrada estándar, nunca como argumento, y el CLI se lanza sin shell. Lo que cuenta se ve en vivo en su sesión.
4. Al terminar, la app junta los cambios reales (`git diff`) y los tokens que dice el CLI. La tarea pasa a **Revisar**, donde ves el resumen, los archivos con `+/−`, el diff completo y el consumo.
5. **Aprobar y confirmar** hace el commit en la rama de la tarea y quita su carpeta. La rama se queda para que la fusiones tú.
6. **Pedir cambios** devuelve la tarea al mismo alumno: sigue en su carpeta y en su misma sesión del CLI (`--resume` / `exec resume`) con lo que le pides. Si está ocupado, espera a que se libere. **Descartar** borra su carpeta y su rama sin tocar tu código.

### Avisos en el chat del profesor

Los permisos pendientes, las entregas para revisar, los fallos y los permisos denegados salen también en el chat del profesor como tarjetas pequeñas (`src/core/notices.ts`, `src/ui/NoticeCard.tsx`). Las pinta la app con el estado del aula: el modelo no las ve y no gastan tokens. Las de permiso llevan los mismos botones que **Revisar** (Aprobar, Denegar y Otra instrucción). Al responder, cada aviso se pliega en una línea; los que llegan seguidos, sin conversación entre medias, se juntan en la misma tarjeta. Desde otra vista, el retrato del profesor enseña cuántos avisos esperan.

El profesor solo recibe un resumen corto de cada tarea (unas 200 palabras, con los archivos y el informe del alumno recortado) cuando le preguntas por ella o tienes que decidir («¿cómo va?», «¿qué opinas de T3?»). Nunca el registro entero del alumno.

Si falla (sin sesión, sin cuota, se para a mano o pasa de 30 minutos), la tarea vuelve a ideas con el motivo y se puede reintentar. Si cierras la app con una tarea real en marcha, al reabrir vuelve a ideas en vez de relanzarse sola.

**Ojo:** sin `--bare`, Claude Code carga los hooks y servidores MCP que tenga el repositorio. Usa Chalkteacher solo en repositorios tuyos.

Un aula guardada por una versión con modo demo se limpia al abrirla (`src/core/legacy.ts`): se quitan las tareas simuladas y las del aula de ejemplo, y las tuyas que aún no habían empezado van al baúl de ideas, para que ningún CLI arranque sin que lo actives.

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
npm ci
codex --version && claude --version   # los dos instalados y con la sesión iniciada
mkdir -p ~/tmp/aula-prueba && cd ~/tmp/aula-prueba && git init && echo "export const saludo = 'hola';" > saludo.ts && git add -A && git commit -m inicio
cd - && npm run app
```

Elige `~/tmp/aula-prueba` como repositorio, contrata al profesor y pídele una tarea para Codex, por ejemplo «que saludo.ts diga hola, Osel». Para probar Claude Code, pídele otra para Claude.

## El profesor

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

## Comandos

| Comando            | Qué hace                                                          |
| ------------------ | ----------------------------------------------------------------- |
| `npm run dev`      | Solo la interfaz en el navegador (explica cómo abrir la app)      |
| `npm test`         | Pruebas del motor y del proceso principal, sin gastar tokens      |
| `npm run test:e2e` | Pruebas de navegador con el puente de mentira, sin gastar tokens  |
| `npm run app`      | Abre la app de escritorio                                         |
| `npm run test:app` | Compila la app y prueba el guardado en SQLite al cerrar y reabrir |
| `npm run check`    | Tipos, lint, formato y pruebas, como en la CI                     |

## Seguridad

- TypeScript estricto y validación con Zod de todo lo que entra al motor.
- Sin HTML crudo (`dangerouslySetInnerHTML` está prohibido por ESLint).
- La versión compilada lleva una CSP que no deja cargar nada de fuera ni conectarse a ningún sitio.
- El servidor de desarrollo solo escucha en `127.0.0.1`.
- Dependencias con versión exacta, `npm audit` en la CI, Dependabot y acciones de GitHub fijadas por commit.

## Hoja de ruta

Se hace en este orden. Cuando un punto se termina, se tacha (~~así~~) y se apunta la PR que lo cerró, para ver de un vistazo qué queda.

Ya hecho antes de esta lista: maqueta del aula con agentes falsos, guardado en SQLite, alumnos reales de Codex y Claude Code con worktrees, diffs y consumo, profesor real que lee el repositorio y prepara las fichas contigo, y archivos en el centro con diff y vista dividida.

### Terminado

- ~~**Permisos.** Lista negra que nada puede saltarse, permiso antes de instalar con aprobar o denegar fuera del chat del profesor, niveles Estricto, Smart y Confiado, y reglas propuestas a partir de lo que apruebas.~~ PR 9 a 12. Falta solo probarlo con los CLI reales en el Mac.
- ~~**Avisos de los alumnos en el chat del profesor, como tarjetas.** Pintadas por la app sin pasar por el modelo, se pliegan al responder y se agrupan. El profesor solo lee un resumen corto por tarea. «Pedir cambios» devuelve la tarea al mismo alumno con su carpeta y su sesión; «Descartar» borra su carpeta.~~ PR 13.
- ~~**Que ningún alumno pierda trabajo.** Al parar o descartar una tarea se para también todo lo que arrancó el CLI (servidores, tests); una tarea que depende de otra empieza con el trabajo aprobado de esa otra, no desde `HEAD`; el id de sesión del CLI se guarda en cuanto empieza y, si la app se cierra a mitad, al volver ofrece «Reanudar» en su misma carpeta; y avisa antes de salir si hay alumnos trabajando o esperando permiso.~~ PR 15. Falta probarlo con los CLI reales en el Mac.
- ~~**Consumo y límites por IA.** A la vista: el uso del límite de 5 horas de cada IA en la barra de abajo, y al pulsarlo el semanal, con la hora de reinicio y aviso al 80 % y al 95 %. Los datos salen de lo que cada CLI ya guarda en tu ordenador (el `rate_limit_event` de Claude Code y el `token_count` de las sesiones de Codex); si no hay dato, dice «sin dato» y nunca inventa un número. Leer el consumo no llama a ningún modelo. El consumo total de los alumnos pasa a los Ajustes de la escuela, y cada alumno muestra coste y tokens en vivo.~~ PR 16.
- ~~**Reparto proporcional, para no gastar tokens en vano**, con las reglas de ODD de base. El profesor no delega lo pequeño y entendido (te da el cambio exacto) y solo parte una tarea con motivo, nunca por tamaño; el encargo al alumno cita literalmente lo que le dijiste al profesor, sin resumirlo; las tareas largas (esfuerzo alto o requisitos largos) llevan una ficha en su carpeta (`.chalkteacher/T<n>.md`, fuera del diff y de la rama) para poder retomarlas; y si la app ve cómo se ejecutan las pruebas, el alumno empieza por la prueba.~~ PR 17.
- ~~**Entregas más claras.** La marca de «este archivo lo tiene otro alumno» dura hasta que apruebas o descartas su tarea, no solo mientras trabaja (en el panel del proyecto y en el aviso al alumno que lo vaya a tocar, también tras reiniciar la app); en «Revisar», una línea con las pruebas que el alumno ejecutó de verdad en su terminal y cómo salió la última vez (o que no ejecutó ninguna); y la fase de cada alumno (explorando, implementando, comprobando), deducida de sus herramientas sin gastar tokens.~~ PR 18.
- ~~**Fuera el modo demo.** La app arranca siempre en real, con el aula vacía: sin profesor ni alumnos simulados, sin el interruptor Simulado/Real, sin el botón Reiniciar ni «Añadir otra IA» (creaba alumnos falsos). Los alumnos falsos quedan solo en las pruebas, y las aulas guardadas con la demo se limpian al abrirlas.~~ Rama `chore/quitar-modo-demo`.

### Pendiente, en orden

1. **Modelo y esfuerzo por nivel.** El profesor solo elige el nivel de la tarea (bajo, medio o alto) y una tabla que editas en Ajustes lo traduce, para cada IA, a un modelo y un esfuerzo (por ejemplo, en Claude: bajo, Sonnet con esfuerzo bajo; alto, Opus con esfuerzo alto). Lo traduce la app, sin gastar tokens, y la ficha te lo enseña antes de apuntarla.
2. **Una ventana que no se atasca.** Medir con 4 o 5 alumnos a la vez y, si hace falta, aplicar sus eventos por lotes. Numerar los eventos y, si la ventana se recarga, pedir el estado de las tareas en marcha sin duplicar nada.
3. **Historial de sesiones y memoria editable** con tope de tamaño.
4. **Aulas por proyecto.** Máximo 3 profesores en la barra lateral. «De vacaciones» pone el proyecto en pausa; «jubilar» elimina al profesor con todo lo suyo, siempre con una confirmación que solo tu clic puede dar. Memoria del profesor en dos capas, y aviso al cambiar su IA.
5. **Chat o terminal por agente.** Puertas de decisión.
6. **Checkpoints para deshacer.** Comentarios por línea en los diffs que viajan con «Pedir cambios» al mismo alumno, como una lista corta.
7. **Ver puertos, actualizar los CLI de IA y mantener el ordenador despierto.**
8. **Automatizaciones y cron.**
9. **Navegador integrado con selección de zonas.**
10. **Skills con carga progresiva**, compresión de contexto del profesor, personalidad en Ajustes, dictado por voz, saludo al «director» al abrir y conectar un repositorio de GitHub.

Más adelante: computer use, hibernar alumnos inactivos, scripts que encadenan herramientas, GitHub, Linear y Jira, bots de Slack y Telegram, app móvil (primero avisos al móvil por ntfy, después una web privada con Pizarra y Revisar detrás de Tailscale), ejecución remota, plugins y varias claves por proveedor.

Mientras tanto: apuntar las decisiones de arquitectura importantes como notas cortas en `docs/adr/`.

Descartado: pasar a Rust, paneles que el agente dibuja por su cuenta, que un modelo reparta las tareas y los modos sin permisos tipo YOLO.

## Licencia

© 2026 Osel (OselkoNico). Todos los derechos reservados. El código está publicado para que se pueda ver, pero no se permite copiarlo, modificarlo ni distribuirlo sin permiso.
