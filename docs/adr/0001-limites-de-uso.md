# 0001 · De dónde salen los límites de uso

Fecha: 9 dic 2026

## Decisión

Los límites de 5 horas y semanales de cada IA se leen solo de lo que sus CLI oficiales ya escriben en el ordenador. Nunca se llama a un modelo ni a un endpoint para saberlos.

- **Claude Code** manda en su salida `stream-json` una línea `rate_limit_event` con `rate_limit_info.unifiedWindows.five_hour` y `seven_day` (`utilization` de 0 a 1 y `resetsAt` en segundos). Se lee al pasar de cada alumno o profesor de Claude y se guarda lo último en SQLite. Comprobado con Claude Code 2.1.340. La statusline también recibe `rate_limits`, pero solo en el modo interactivo, y usarla obligaría a tocar tu configuración de Claude Code.
- **Codex** apunta en sus sesiones (`~/.codex/sessions/AAAA/MM/DD/rollout-*.jsonl`) eventos `token_count` con `rate_limits.primary` (300 min) y `secondary` (10080 min), con `used_percent` y `resets_at` en segundos. La app lee el final de las sesiones más recientes cada minuto y al acabar cada tarea, también las que abres tú en la terminal. Algunas líneas traen `rate_limits: null`: se saltan. Comprobado con codex-cli 0.174.0.

## Por qué

- Leer el consumo no puede gastar tokens.
- Los endpoints no documentados (como `wham/usage` de Codex) pueden cambiar o romperse sin aviso, y piden credenciales que la app no toca.
- Si no hay dato, o la ventana ya se reinició, se dice «sin dato»: un número viejo o inventado es peor que ninguno.

## Consecuencias

- El dato de Claude solo se refresca cuando trabaja un alumno o el profesor de Claude desde la app; el de Codex, cada vez que Codex trabaja, sea desde la app o no.
- Si un CLI cambia el formato, la barra pasa a «sin dato» y las pruebas con las líneas reales (`src/core/limits.test.ts`) avisan.
