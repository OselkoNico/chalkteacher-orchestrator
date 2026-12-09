// Un CLI de mentira que arranca un proceso hijo (como un servidor de desarrollo)
// y cuenta su pid. Con FAKE_MODE=leave sale enseguida y deja al hijo vivo.
import { spawn } from 'node:child_process';

const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
process.stdout.write(`${JSON.stringify({ type: 'hijo', pid: child.pid })}\n`);
if (process.env.FAKE_MODE === 'leave') process.exit(0);
// Ignora el Ctrl+C cortés, como un CLI que tarda en parar.
process.on('SIGINT', () => undefined);
setInterval(() => {}, 1000);
