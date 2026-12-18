# Chalkteacher

**Español** · [English](README.md)

Una app de escritorio para Mac que dirige agentes de IA de programación como si fueran una clase. Tú eres el **director**. El **profesor** planifica el trabajo contigo en un chat. Los **alumnos** son los CLI oficiales de Claude Code y Codex, que trabajan en paralelo en tu ordenador con tu propia suscripción. La **pizarra** enseña quién hace qué, y nada se confirma en Git hasta que tú lo apruebas.

<!-- Vídeo de presentación (castellano): va aquí. -->

**Contenido:** [Cómo funciona](#cómo-funciona) · [Capturas](#capturas) · [Empezar](#empezar) · [El profesor](#el-profesor) · [La pizarra](#la-pizarra) · [Los alumnos](#los-alumnos) · [Permisos](#permisos) · [Revisión y Git](#revisión-y-git) · [Herramientas de trabajo](#herramientas-de-trabajo) · [Consumo y límites](#consumo-y-límites) · [Ajustes y atajos](#ajustes-y-atajos) · [Seguridad y privacidad](#seguridad-y-privacidad) · [Por dentro](#por-dentro) · [Más adelante](#más-adelante)

## Cómo funciona

1. **Hablas con el profesor.** Le explicas lo que quieres, y él lee el proyecto y prepara contigo una ficha: qué hay que hacer, cuándo se da por terminado, qué archivos o zona toca y quién lo hace.
2. **La tarea va a la pizarra.** La coge un alumno libre, que trabaja en su propia copia del repositorio y en su propia rama. Tu copia de trabajo no se toca.
3. **Miras si te apetece.** La sesión de cada alumno enseña en vivo lo que dice su CLI, las herramientas que usa y los archivos que edita. Si necesita algo arriesgado, te pregunta antes.
4. **Revisas la entrega.** Ves el diff, las pruebas que el alumno ha ejecutado de verdad y los tokens gastados. La apruebas, pides cambios o la descartas.
5. **La integras cuando quieras.** Fusionar, publicar la rama y abrir una PR son pasos separados, cada uno con su confirmación.

El reparto de tareas, las esperas y los avisos de estado son código, no un modelo, así que no gastan tokens.

## Capturas

![El aula: el chat del profesor, los alumnos a la izquierda y una entrega por revisar a la derecha](docs/capturas/aula.webp)

| La pizarra                                                    | Ajustes de la escuela                                                                  |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| ![La pizarra, una sección por IA](docs/capturas/pizarra.webp) | ![Ajustes de la escuela: nombre, idioma, apariencia y más](docs/capturas/ajustes.webp) |

| Revisar una entrega                                                           | El navegador integrado                                                                                               |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| ![Revisión completa de una entrega, con su diff](docs/capturas/revision.webp) | ![El navegador junto al chat, con un botón señalado y el cambio que se pide](docs/capturas/navegador-integrado.webp) |

_Las capturas usan datos inventados y están en inglés. La interfaz está en castellano y en inglés._

## Empezar

Necesitas un Mac, Node.js 24 LTS (`nvm use` lo coge de `.nvmrc`) y los CLI de [Codex](https://github.com/openai/codex) y [Claude Code](https://docs.anthropic.com/claude-code), instalados y con la sesión iniciada.

```bash
npm ci
npm run app
```

La app arranca con el aula vacía. Elige tu proyecto en la barra lateral (una carpeta o un repositorio clonado de GitHub), contrata a su profesor y cuéntale qué quieres construir.

> Usa Chalkteacher solo con tus propios repositorios: Claude Code carga los hooks y servidores MCP que traiga el repositorio.

### Instalar la app

Para usar Chalkteacher como una app normal del Mac en vez de abrirla desde el código, crea su instalador en tu Mac:

```bash
npm ci
npm run dist
```

Deja `out/make/Chalkteacher-<versión>-<arquitectura>.dmg` (`arm64` en los Mac con Apple silicon). Ábrelo y arrastra Chalkteacher a Aplicaciones.

La app aún no está firmada con un certificado de Apple Developer, así que macOS la bloquea la primera vez que la abres. Para permitirla una vez:

- **macOS 15 Sequoia o posterior:** abre Chalkteacher, cierra el aviso y ve a **Ajustes del Sistema > Privacidad y seguridad**; pulsa **Abrir igualmente** junto al mensaje de Chalkteacher.
- **macOS 14 o anterior:** haz clic derecho (o Control-clic) en Chalkteacher dentro de Aplicaciones, elige **Abrir** y confírmalo.

La app instalada guarda sus datos en `~/Library/Application Support/Chalkteacher`. `npm run app` usa otra carpeta (`~/Library/Application Support/chalkteacher-orchestrator`), así que probar cambios nunca toca las aulas de la app que usas de verdad. Pueden estar abiertas las dos a la vez.

## El profesor

Cada proyecto tiene su profesor. Al contratarlo eliges su animal, la IA con la que piensa (Claude Code o Codex), el modelo y el esfuerzo. Todo se puede cambiar después desde la rueda de su recuadro.

- **Solo lee mientras habláis.** Consulta el repositorio para preparar la tarea, pero no edita, no ejecuta órdenes ni carga servidores MCP.
- **Fichas que confirmas tú.** Cada ficha va a la pizarra, al baúl de ideas o a una fecha y hora, y solo cuando pulsas su botón o dices que sí. Tus palabras le llegan al alumno tal cual.
- **Lo pequeño lo hace él.** Si un cambio no merece repartirse, lo hace el profesor con las mismas reglas que un alumno: rama propia, los mismos permisos y tu revisión. Puedes seguirlo en vivo en **Su trabajo**.
- **Memoria que puedes editar.** Una parte sobre cómo trabajas (común a todos los proyectos) y otra sobre este proyecto. Las dos tienen un tope de tamaño y las guarda la app, así que sobreviven a un cambio de IA.
- **Historial de conversaciones.** Se guardan las últimas 30 de cada proyecto para releerlas. Si una conversación pesa demasiado, la app la comprime sin llamar a ningún modelo.
- **Personalidad.** Directo, didáctico, cercano o exigente. Solo cambia cómo te habla.
- **Skills del proyecto.** Ve un resumen de las que haya en `.claude/skills` y `.agents/skills`, y solo lee una entera cuando la tarea la necesita.
- **Comandos con barra.** Escribe `/` para verlos: `/clear`, `/compact`, `/model`, `/effort`, `/resume`, `/skills`, `/status`, `/usage`… Se llaman como en el CLI del profesor y los atiende la app, sin gastar tokens.
- **Respuestas gratis.** «¿Cómo va?», «aprueba T1», «activa T4» y «¿qué archivos tocan?» las contesta el código.
- **Avisos como tarjetas.** Los permisos, las entregas y los fallos salen en el chat con sus botones, y se pliegan en una línea al contestarlos.

**Varias aulas.** Puedes tener hasta tres profesores, cada uno con su proyecto, su pizarra y sus conversaciones, y cambiar de uno a otro con un clic. Un aula se puede ir de vacaciones (se queda en pausa), y un profesor se puede trasladar a otro proyecto o jubilar.

## La pizarra

Tiene una sección por IA, con las columnas Lista, En marcha, Bloqueada, En revisión y Terminada. También puedes agruparla por estado, alumno o dependencias, buscar en ella y marcar prioridades.

- **En paralelo y sin pisarse.** Las tareas independientes van a la vez. Las que tocan la misma zona del proyecto se turnan, y la que depende de otra espera a que apruebes esa otra.
- **Baúl de ideas.** Para lo que aún no quieres empezar. Apunta ideas a mano, con una plantilla o con el profesor; la IA se elige al mandarlas a la pizarra.
- **Programadas.** Tareas que empiezan a una hora o cuando termina otra.
- **Automatizaciones.** Tareas que se repiten («cada lunes a las nueve, lista los TODO»), como mucho una vez por hora. Se pueden pausar, reanudar, lanzar ya o borrar, y se saltan una vuelta si la tarea anterior sigue abierta. La app tiene que estar abierta.
- **Papelera.** Las ideas y entregas descartadas conservan su carpeta, su rama y sus puntos de control hasta que las borres del todo.
- **Pendientes.** Todo lo que espera tu respuesta, en todas tus aulas.

## Los alumnos

Cada alumno tiene un pupitre fijo y el animal que tú elijas, y trabaja con el CLI oficial de su IA.

| IA     | Qué puede hacer sin preguntar                                                                        |
| ------ | ---------------------------------------------------------------------------------------------------- |
| Claude | Editar archivos en la carpeta de la tarea, pasar las pruebas y consultar Git. Sin commits ni pushes. |
| Codex  | Escribir dentro de la carpeta de la tarea, en su propio sandbox y sin red.                           |

- **Modelo y esfuerzo por nivel.** El profesor solo elige bajo, medio o alto. Una tabla en los ajustes de la escuela lo convierte en un modelo y un esfuerzo para cada IA.
- **La prueba primero.** Si la app sabe cómo se pasan las pruebas del proyecto, el alumno empieza por la prueba.
- **Un plan antes de tocar nada.** En las tareas delicadas puedes pedir primero un plan. Contestas **Seguir**, **Cambiar el plan…** o **Parar**.
- **Fases.** Ves si está explorando, implementando o comprobando.
- **El trabajo no se pierde.** Si la app se cierra a medias, ofrece reanudar la tarea en la misma carpeta y sesión. También te avisa antes de salir si alguien está trabajando.
- **Topes.** Un turno se corta a los 30 minutos, y pasarse del presupuesto de tokens del nivel (150.000, 500.000 o 1,5 millones, sin contar la caché) necesita tu permiso. Codex solo informa de sus tokens al acabar cada turno.

## Permisos

Deciden unas reglas fijas, no el modelo:

- **Siempre prohibido:** `sudo`, commits y pushes de un alumno, publicar paquetes, escribir o borrar fuera de su carpeta, secretos y claves, hooks de Git, ajustes del Mac y ejecutar código descargado. Ni siquiera se te ofrece aprobarlo.
- **Necesita tu permiso:** instalar paquetes, usar internet, leer fuera de su carpeta, borrar carpetas enteras, arrancar servidores o tocar un archivo que está cambiando otro alumno.
- **Permitido:** todo lo demás, dentro de su carpeta.

Cada petición dice con palabras normales qué quiere hacer, por qué, y la orden exacta. Puedes aprobarla, denegarla o dar otra indicación.

Cada proyecto tiene un nivel para lo que necesita permiso:

| Nivel               | Qué aprueba por su cuenta                                                                                 |
| ------------------- | --------------------------------------------------------------------------------------------------------- |
| Estricto            | Nada.                                                                                                     |
| Smart (por defecto) | Lo de poco riesgo, como instalar lo que el proyecto ya pide, y lo que cubran tus reglas.                  |
| Confiado            | Casi todo. Sigue preguntando por borrar carpetas, órdenes encadenadas, choques de archivos y presupuesto. |

Si apruebas lo mismo dos veces, la app te propone una regla. Todo lo que se aprueba solo queda en el historial con su motivo.

Con Claude, un guardián comprueba cada herramienta antes de que se use y espera tu respuesta. A Codex no se le puede pausar a mitad de turno: cuenta con su sandbox y con un vigilante que corta el CLI si aparece una orden prohibida, y pide permiso al final del turno.

## Revisión y Git

- **Revisión completa** en el centro de la ventana: archivos, diff unificado o dividido y marcas de lo que ya has revisado. Las entregas muy grandes van por páginas.
- **Lo que se ha probado de verdad.** Las órdenes de pruebas que ejecutó el alumno y cómo acabó la última, no lo que cuenta su resumen.
- **Comentarios en líneas.** Pulsa una línea, escribe qué hay que cambiar y mándalo todo con **Pedir cambios**. Sigue el mismo alumno en la misma sesión.
- **Puntos de control.** Cada entrega con cambios es una foto. Puedes compararlas y volver a una anterior sin perder el estado actual.
- **Segunda opinión.** La otra IA puede revisar el diff. Es opcional y gasta cuota, así que pregunta antes.
- **Aprobar y confirmar** hace el commit en la rama de la tarea.
- **Integración.** Comparar, fusionar, publicar, abrir una PR en borrador, mirar la CI y limpiar la rama. Cada paso se activa después del que necesita y dice qué va a hacer antes de hacerlo. Los de GitHub usan tu sesión de `gh`.

## Herramientas de trabajo

- **Navegador integrado.** Abre tu app en localhost junto al chat, pulsa **Señalar**, elige un elemento o una zona y di qué hay que cambiar. Al profesor le llegan tus palabras con el selector y el HTML. Solo abre direcciones de tu ordenador.
- **Archivos y editor.** Recorre el proyecto, mira qué ha cambiado, edita y guarda, o abre el archivo en tu editor (Zed, VS Code…). Puedes adjuntar un trozo seleccionado a tu mensaje para el profesor.
- **Terminal.** Una shell de verdad en tu repositorio, en su pestaña del panel del proyecto. Solo escribes tú.
- **Puertos abiertos.** Los servidores que tienen en marcha los alumnos o tu terminal, con botones para abrirlos o pararlos.
- **Dictado por voz.** Con Whisper local, que transcribe en tu Mac sin mandar el audio a ningún sitio, o con el dictado de macOS.
- **GitHub.** Busca entre tus repositorios y clona uno como proyecto nuevo.
- **Botón del café.** Mantiene despiertos el Mac y la pantalla mientras la clase trabaja.

## Consumo y límites

- La barra de estado enseña cuánto llevas gastado del límite de 5 horas de cada IA, y el semanal al pulsar, con avisos al 80 % y al 95 %. El dato sale de lo que ya cuentan los CLI; si no lo hay, pone «sin dato».
- Cada tarea enseña sus tokens, y su coste estimado cuando el CLI lo da.
- Los ajustes de la escuela desglosan el consumo por día o semana, de un proyecto o de todas las aulas. Puedes poner un presupuesto que te avisa sin parar el trabajo.

## Ajustes y atajos

En **Ajustes de la escuela** cambias tu nombre, el idioma (castellano o inglés), el tema claro u oscuro, el modo compacto, la escala, las animaciones, el nombre y color del aula, las notificaciones de escritorio con horario de silencio, el dictado, el editor de código y la tabla de niveles. También salen las versiones instaladas de los CLI y se actualizan desde ahí.

El idioma cambia la interfaz. Lo que escriben el profesor y los alumnos con su modelo sigue en castellano por ahora.

| Atajo (⌘ o Ctrl) | Qué hace                              |
| ---------------- | ------------------------------------- |
| `K`              | Buscar acciones, tareas y aulas       |
| `P`              | Buscar un archivo                     |
| `Mayús` + `F`    | Buscar en conversaciones anteriores   |
| `B`              | Modo concentración                    |
| `J`              | Terminal                              |
| `1` · `2` · `3`  | Chat del profesor · Pizarra · Revisar |

Todos se pueden cambiar en los ajustes.

## Seguridad y privacidad

- **Tus cuentas se quedan en tus CLI.** La app lanza los programas oficiales y nunca lee ni guarda credenciales. Lo que leen los agentes se manda a su proveedor, igual que cuando usas el CLI en una terminal.
- **Tus datos se quedan en tu Mac.** Las aulas, las conversaciones, la memoria y las preferencias se guardan en SQLite, en la carpeta de datos de la app.
- **Ventana cerrada a cal y canto.** Sandbox, aislamiento de contexto, sin Node, una CSP estricta, sin navegación externa y una lista cerrada de mensajes validados con Zod.
- **Navegador aislado.** La página que abres no puede llegar a la app, guardar cookies en disco, descargar archivos ni pedir permisos.
- **Hooks de Git bajo control.** El commit de una tarea no ejecuta hooks. Los tuyos sí se ejecutan al fusionar o publicar, salvo que la entrega los haya cambiado.
- **Dependencias.** Versiones exactas, `npm audit` en la CI, Dependabot y GitHub Actions fijadas por commit.

## Por dentro

Electron, React, TypeScript, Vite, SQLite, Zod, CodeMirror y xterm.js. Probado con Vitest y Playwright.

```
src/
  core/        el motor, sin React: tareas, permisos, horarios, límites
  ui/          componentes y estilos (CSS Modules)
  i18n/        textos de la interfaz en castellano e inglés
electron/      proceso principal: ventana, SQLite, Git, terminal, navegador, dictado
  agents/      lanza Claude Code y Codex, con sus worktrees y el guardián
e2e/           pruebas de la interfaz en el navegador
e2e-app/       pruebas de la app empaquetada
docs/adr/      decisiones de arquitectura
```

El motor es una función pura, `reducer(estado, acción) → estado nuevo`. Cada tarea va en su propio worktree de Git, y los puntos de control son commits guardados fuera de cualquier rama. El porqué de las decisiones principales está en [`docs/adr/`](docs/adr).

| Comando            | Qué hace                                        |
| ------------------ | ----------------------------------------------- |
| `npm run app`      | Abre la app de escritorio                       |
| `npm run package`  | Construye la app en `out/`                      |
| `npm run dist`     | Crea el instalador `.dmg` en `out/make/`        |
| `npm run dev`      | Solo la interfaz, en el navegador (sin agentes) |
| `npm run check`    | Tipos, lint, formato y pruebas unitarias        |
| `npm run test:e2e` | Pruebas de la interfaz                          |
| `npm run test:app` | Empaqueta la app y la prueba                    |

Las pruebas usan agentes de mentira, así que no gastan tokens. La app no tiene modo de demostración.

## Más adelante

Lo que está previsto, sin un orden concreto:

- **Más IAs.** Abrir Chalkteacher a otros agentes con CLI, como OpenCode o Gemini CLI, sobre una base de adaptadores común, para que añadir uno sea solo escribir su adaptador.
- **App para el móvil.** Primero, notificaciones push con ntfy. Después, una web privada con la Pizarra y Revisar, detrás de Tailscale.
- **Uso del ordenador.** Que los agentes puedan trabajar con otras apps del ordenador.
- **Ejecución en remoto.** Que los alumnos trabajen en otra máquina.
- **Sincronización ampliada con GitHub.**
- **Plugins.**
- **Varias claves por proveedor.**
- **Hibernar a los alumnos que no hacen nada.**
- **Scripts que encadenan herramientas.**

## Licencia

Copyright © 2026 Osel Francisco Nicolás Benitez. Todos los derechos reservados.

Puedes descargar y usar Chalkteacher gratis, también en tu trabajo. No puedes modificarla, redistribuirla, venderla ni descompilarla, salvo en lo que la ley permita. El código es público para que se pueda leer, no para reutilizarlo. Se ofrece tal cual, sin garantías. Los términos completos (en inglés) están en [`LICENSE`](LICENSE).

Los componentes de terceros conservan sus propias licencias. Sus avisos van dentro de la app, en **Ajustes > Acerca de > Licencias de terceros** (generados desde las dependencias de producción con `npm run licenses`, más los avisos propios de Electron y Chromium).
