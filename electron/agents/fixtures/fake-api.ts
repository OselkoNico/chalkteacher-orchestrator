import { createServer } from 'node:http';

/**
 * Un servidor de mentira con la forma de la API de Anthropic, para probar el
 * Claude Code de verdad sin sesión ni tokens: en cada turno pide la siguiente
 * herramienta del guion y, al acabarse, contesta un texto.
 */
export interface Step {
  name: string;
  input: Record<string, unknown>;
}

export async function fakeApi(steps: Step[]) {
  /** Cada petición con herramientas, tal como la manda Claude Code. */
  const requests: string[] = [];
  let sent = 0;
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += String(chunk)));
    req.on('end', () => {
      if (req.method !== 'POST' || !req.url?.startsWith('/v1/messages')) {
        res.writeHead(404, { 'content-type': 'application/json' }).end('{}');
        return;
      }
      if (req.url.includes('count_tokens')) {
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":10}');
        return;
      }
      const main = (JSON.parse(body) as { tools?: unknown[] }).tools?.length;
      if (main) requests.push(body);
      const step = main ? steps[sent] : undefined;
      if (step) sent += 1;
      const block = step
        ? { type: 'tool_use', id: `toolu_${sent}`, name: step.name, input: {} }
        : { type: 'text', text: '' };
      const delta = step
        ? { type: 'input_json_delta', partial_json: JSON.stringify(step.input) }
        : { type: 'text_delta', text: 'Hecho.' };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const usage = { input_tokens: 10, output_tokens: 5 };
      for (const event of [
        {
          type: 'message_start',
          message: {
            id: `msg_${requests.length}`,
            type: 'message',
            role: 'assistant',
            model: 'claude-sonnet-5-6',
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage,
          },
        },
        { type: 'content_block_start', index: 0, content_block: block },
        { type: 'content_block_delta', index: 0, delta },
        { type: 'content_block_stop', index: 0 },
        {
          type: 'message_delta',
          delta: { stop_reason: step ? 'tool_use' : 'end_turn', stop_sequence: null },
          usage,
        },
        { type: 'message_stop' },
      ])
        res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      res.end();
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { url: `http://127.0.0.1:${port}`, requests, close: () => server.close() };
}
