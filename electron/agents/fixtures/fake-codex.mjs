// Un Codex de mentira para las pruebas: habla como `codex exec --json`.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const prompt = readFileSync(0, 'utf8');
if (process.env.FAKE_LOG) writeFileSync(process.env.FAKE_LOG, `${process.cwd()}\n`, { flag: 'a' });
const mode = process.env.FAKE_MODE ?? 'ok';
const say = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);

say({ type: 'thread.started', thread_id: 'hilo-1-de-prueba' });
say({ type: 'turn.started' });

if (mode === 'slow') {
  setTimeout(() => process.exit(0), 20_000);
} else if (mode === 'push') {
  // Intenta algo de la lista negra y se queda «ejecutándolo»: el vigilante lo para.
  say({
    type: 'item.started',
    item: { id: 'i1', type: 'command_execution', command: "bash -lc 'npm test && git push'" },
  });
  setTimeout(() => process.exit(0), 20_000);
} else if (mode === 'resume') {
  // Cuenta lo que le llegó al seguir su sesión, para comprobar el encargo.
  say({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: prompt } });
  say({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5 } });
} else if (mode === 'fail') {
  say({ type: 'error', message: 'Se cortó la conexión' });
  say({ type: 'turn.failed', error: { message: 'Has llegado al límite de uso' } });
  process.exit(1);
} else {
  say({
    type: 'item.completed',
    item: {
      id: 'i1',
      type: 'command_execution',
      command: "bash -lc 'cat saludo.ts'",
      exit_code: 0,
      status: 'completed',
    },
  });
  writeFileSync(join(process.cwd(), 'saludo.ts'), "export const saludo = 'hola, Osel';\n");
  say({
    type: 'item.completed',
    item: {
      id: 'i2',
      type: 'file_change',
      changes: [{ path: join(process.cwd(), 'saludo.ts'), kind: 'update' }],
      status: 'completed',
    },
  });
  say({ type: 'item.completed', item: { id: 'i3', type: 'reasoning', text: 'pensando' } });
  say({
    type: 'item.completed',
    item: {
      id: 'i4',
      type: 'agent_message',
      text:
        mode === 'permiso'
          ? 'Cambié el saludo, pero faltan las dependencias.\nPERMISO: npm ci | para pasar las pruebas'
          : `He cambiado el saludo. Encargo: ${prompt.split('\n')[0]}`,
    },
  });
  say({
    type: 'turn.completed',
    usage: { input_tokens: 1200, cached_input_tokens: 800, output_tokens: 90 },
  });
}
