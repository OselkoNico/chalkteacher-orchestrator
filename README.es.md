# Chalkteacher

**Español** · [English](README.md)

Una app de escritorio para Mac que dirige a Claude Code y Codex como si fueran una clase: un **profesor** planifica el trabajo contigo, los **alumnos** lo hacen en paralelo y nada llega a tu código hasta que tú lo apruebas.

https://github.com/user-attachments/assets/07660b93-f78f-4193-812f-81e7b0667ab6

## Funciones

**Planificar**

- **Un profesor por proyecto.** Lee el repositorio y prepara cada tarea contigo en un chat. Tú eliges su IA, modelo, esfuerzo y personalidad, y puedes editar lo que recuerda.
- **Pizarra.** Quién hace qué, con prioridades y dependencias. Las tareas que tocan la misma zona se turnan.
- **Baúl de ideas, tareas programadas y automatizaciones.** Para más tarde, para una hora concreta o para cada lunes a las nueve.
- **Hasta tres aulas**, cada una con su proyecto, y una bandeja con todo lo que espera tu respuesta.

**Trabajar**

- **Alumnos en paralelo.** Cada uno usa el CLI oficial de su IA, con tu propia suscripción, en una copia aparte del repositorio y en su propia rama. Puedes verlos en vivo.
- **Permisos.** Las órdenes peligrosas se bloquean y las arriesgadas te preguntan antes. Además, los alumnos ejecutan sus órdenes en un sandbox, sin internet y sin escribir fuera de su carpeta. Hay tres niveles: Estricto, Smart y Confiado.
- **Primero el plan.** En las tareas delicadas, el alumno propone un plan y espera tu respuesta.
- **Modelo y esfuerzo por nivel**, para que lo pequeño no gaste el modelo más caro.

**Revisar**

- **Revisión completa.** El diff, las pruebas que se han ejecutado de verdad, comentarios en líneas y, si quieres, una segunda opinión de la otra IA.
- **Puntos de control.** Vuelve a una entrega anterior sin perder la actual.
- **Git paso a paso.** Fusionar, publicar, abrir una PR en borrador y mirar la CI, cada cosa con su confirmación.

**Y además**

- **Navegador integrado.** Abre tu app en localhost, señala algo y pide el cambio.
- **Editor de archivos, terminal y puertos abiertos**, sin salir de la app.
- **Dictado por voz** con Whisper local: el audio no sale de tu ordenador.
- **Consumo.** Los límites de 5 horas y semanales de cada IA, y los tokens de cada tarea. Al 95 % de un límite, las tareas nuevas de esa IA esperan a que se reinicie, salvo que las empieces tú.
- **Interfaz en castellano e inglés**, tema claro y oscuro, y atajos que puedes cambiar (`⌘K`, o `Ctrl+K` en Linux, lo busca todo).

## Instalar

Necesitas un Mac o Linux, Node.js 24 LTS (`nvm use` lo coge de `.nvmrc`) y los CLI de [Codex](https://github.com/openai/codex) y [Claude Code](https://docs.anthropic.com/claude-code), instalados y con la sesión iniciada. Si a uno le falta la sesión, la app te avisa y te dice con qué orden iniciarla y deja en espera las tareas nuevas de esa IA hasta que lo hagas.

En Linux, los alumnos Claude necesitan además `bubblewrap` y `socat` para su sandbox (`sudo apt install bubblewrap socat` en Debian y Ubuntu). Si faltan, o el sistema los bloquea, la app te avisa y te dice cómo arreglarlo.

Para abrirla desde el código:

```bash
npm ci
npm run app
```

### Instalar la app

Para usar Chalkteacher como una app normal en vez de abrirla desde el código, crea su instalador en tu ordenador:

```bash
npm ci
npm run dist
```

#### En un Mac

Deja `out/make/Chalkteacher-<versión>-<arquitectura>.dmg` (`arm64` en los Mac con Apple silicon). Ábrelo y arrastra Chalkteacher a Aplicaciones.

La app aún no está firmada con un certificado de Apple Developer, así que macOS la bloquea la primera vez que la abres. Para permitirla una vez:

- **macOS 15 Sequoia o posterior:** abre Chalkteacher, cierra el aviso y ve a **Ajustes del Sistema > Privacidad y seguridad**; pulsa **Abrir igualmente** junto al mensaje de Chalkteacher.
- **macOS 14 o anterior:** haz clic derecho (o Control-clic) en Chalkteacher dentro de Aplicaciones, elige **Abrir** y confírmalo.

#### En Linux

En Debian, Ubuntu y derivadas deja `out/make/chalkteacher_<versión>_<arquitectura>.deb`. Instálalo con `sudo apt install ./out/make/chalkteacher_<versión>_<arquitectura>.deb` y abre Chalkteacher desde el menú de aplicaciones. Para otras distribuciones aún no hay paquete: abre la app desde el código.

#### Tus datos

La app instalada guarda sus datos en `~/Library/Application Support/Chalkteacher` (`~/.config/Chalkteacher` en Linux). `npm run app` usa otra carpeta (`chalkteacher-orchestrator`, al lado), así que probar cambios nunca toca las aulas de la app que usas de verdad. Pueden estar abiertas las dos a la vez.

## Usar

1. **Elige tu proyecto** en la barra lateral, una carpeta o un repositorio de GitHub, y contrata a su profesor.
2. **Cuéntale al profesor qué quieres.** Prepara una ficha con lo que hay que hacer y cuándo se da por terminado.
3. **Apúntala en la pizarra.** La coge un alumno libre. Si necesita permiso, te llega un aviso.
4. **Revisa la entrega.** Apruébala, pide cambios o descártala.
5. **Fusiónala cuando quieras.** Hasta entonces se queda en su propia rama.

> Usa Chalkteacher solo con repositorios de los que te fíes: los alumnos de Claude cargan los hooks y servidores MCP que traiga el repositorio, y esos van fuera del sandbox. La app te avisa antes de abrir un proyecto así.

## Capturas

![El aula: el chat del profesor, los alumnos a la izquierda y una entrega por revisar a la derecha](docs/capturas/aula.webp)

| La pizarra                                                    | Ajustes de la escuela                                                                  |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| ![La pizarra, una sección por IA](docs/capturas/pizarra.webp) | ![Ajustes de la escuela: nombre, idioma, apariencia y más](docs/capturas/ajustes.webp) |

| Revisar una entrega                                                           | El navegador integrado                                                                                               |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| ![Revisión completa de una entrega, con su diff](docs/capturas/revision.webp) | ![El navegador junto al chat, con un botón señalado y el cambio que se pide](docs/capturas/navegador-integrado.webp) |

_Las capturas usan datos inventados y están en inglés. La interfaz está en castellano y en inglés._

## Privacidad

Las aulas, las conversaciones y las preferencias se guardan en tu ordenador. La app nunca lee ni guarda tus credenciales: lanza los CLI oficiales, que mandan a su proveedor lo que leen, igual que en una terminal.

## Desarrollo

Electron, React, TypeScript, Vite y SQLite. El motor que reparte las tareas es código, así que no gasta tokens. Las decisiones de arquitectura están en [`docs/adr/`](docs/adr).

| Comando               | Qué hace                                                                |
| --------------------- | ----------------------------------------------------------------------- |
| `npm run dev`         | Solo la interfaz, en el navegador (sin agentes)                         |
| `npm run check`       | Tipos, lint, formato y pruebas unitarias                                |
| `npm run test:e2e`    | Pruebas de la interfaz                                                  |
| `npm run test:app`    | Empaqueta la app y la prueba                                            |
| `npm run test:claude` | Prueba el sandbox con tu Claude Code instalado (sin tokens)             |
| `npm run test:codex`  | Prueba los alumnos con tu Codex CLI instalado y su sandbox (sin tokens) |

Las pruebas usan agentes de mentira, así que tampoco gastan tokens.

## Más adelante

Lo que está previsto, sin un orden concreto:

- **Más IAs.** Abrir Chalkteacher a otros agentes con CLI, como OpenCode o Gemini CLI, sobre una base de adaptadores común, para que añadir uno sea solo escribir su adaptador.
- **Soporte para Windows.** Hoy la app funciona en Mac y Linux.
- **App para el móvil.** Primero, notificaciones push con ntfy. Después, una web privada con la Pizarra y Revisar, detrás de Tailscale.
- **Uso del ordenador.** Que los agentes puedan trabajar con otras apps del ordenador.
- **Ejecución en remoto.** Que los alumnos trabajen en otra máquina.
- **Sincronización ampliada con GitHub.**
- **Plugins.**
- **Varias claves por proveedor.**
- **Hibernar a los alumnos que no hacen nada.**
- **Scripts que encadenan herramientas.**

## Licencia

Chalkteacher es gratis y de código abierto, con [licencia MIT](LICENSE) (texto en inglés).

Copyright © 2026 Osel Francisco Nicolás Benitez.

Los componentes de terceros conservan sus propias licencias. Sus avisos van dentro de la app, en **Ajustes > Acerca de > Licencias de terceros** (generados desde las dependencias de producción con `npm run licenses`, más los avisos propios de Electron y Chromium).
