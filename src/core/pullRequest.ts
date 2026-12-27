import type { Strings } from '../i18n';
import type { Check } from './delivery';
import { isWebLink, linkLabel } from './markdown';
import { isLastDelivery } from './review';
import type { Task } from './types';

/**
 * La descripción de la PR que abre la app: qué cambia y qué pruebas se
 * ejecutaron. Sale de lo que ya se sabe de la entrega, sin gastar tokens.
 *
 * Es texto público: nunca lleva tu petición literal al profesor ni las
 * carpetas de tu equipo, y no menciona a nadie en GitHub.
 */

/** Lo que se enseña de la descripción antes de abrir la PR: el diálogo no se desplaza. */
export const PREVIEW_MAX = 700;

/** Archivos que se listan cuando no hay resumen; el resto se cuenta. */
const MAX_FILES = 20;

type PrTask = Pick<Task, 'id' | 'summary' | 'checks' | 'changes' | 'checkpoints' | 'restoredTo'>;

/** `folders`: carpetas de este equipo que no deben salir, con lo que va en su lugar. */
export function prBody(
  task: PrTask,
  s: Strings['pullRequest'],
  folders: readonly (readonly [folder: string, shown: string])[] = [],
): string {
  // Si volviste a un punto anterior, el resumen y las pruebas son de otra versión.
  const current = isLastDelivery(task);
  const summary = current ? publicText(task.summary ?? '') : '';
  const lines = [`## ${s.summary}`, '', summary || fileList(task, s), '', `## ${s.tests}`, ''];
  if (!current) lines.push(s.otherVersion);
  else if (task.checks.length === 0) lines.push(s.noTests);
  else lines.push(...task.checks.map((check) => checkLine(check, s)), '', s.testsSource);
  lines.push('', '---', '', `Chalkteacher · ${task.id}`);
  return folders.reduce((text, [folder, shown]) => {
    return folder ? text.split(folder).join(shown) : text;
  }, lines.join('\n'));
}

/** El principio de la descripción, para el diálogo, y cuánto falta. */
export function prPreview(body: string, s: Strings['pullRequest']): string {
  if (body.length <= PREVIEW_MAX) return body;
  return `${body.slice(0, PREVIEW_MAX).trimEnd()}…\n\n${s.more(body.length - PREVIEW_MAX)}`;
}

function checkLine({ command, runs, ok }: Check, s: Strings['pullRequest']): string {
  const [mark, result] =
    ok === true ? ['✅', s.passed] : ok === false ? ['❌', s.failed] : ['❔', s.unknown];
  return `- ${mark} ${code(command)}: ${result}${runs > 1 ? s.runs(runs) : ''}`;
}

function fileList(task: PrTask, s: Strings['pullRequest']): string {
  if (task.changes.length === 0) return s.noSummary;
  const files = task.changes
    .slice(0, MAX_FILES)
    .map((c) => `- ${code(c.path)} (+${c.added} −${c.removed})`);
  const rest = task.changes.length - files.length;
  return [
    s.noSummary,
    '',
    s.changedFiles,
    '',
    ...files,
    ...(rest > 0 ? [`- ${s.moreFiles(rest)}`] : []),
  ].join('\n');
}

/** Código en línea aunque el texto lleve comillas invertidas. */
function code(text: string): string {
  const line = text.replace(/\s+/g, ' ');
  return line.includes('`') ? `\`\` ${line} \`\`` : `\`${line}\``;
}

/** Bloques y trozos de código: lo de dentro se deja tal cual. */
const CODE = /(^[ \t]*```[\s\S]*?^[ \t]*```[ \t]*$|`[^`\n]+`)/m;

/** El resumen del alumno, listo para GitHub. */
function publicText(summary: string): string {
  let text = summary.trim();
  // Un bloque de código sin cerrar se comería las pruebas.
  if ((text.match(/^[ \t]*```/gm) ?? []).length % 2 === 1) text += '\n```';
  return text
    .split(CODE)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            // Un archivo del proyecto no es un enlace que funcione en la PR: solo su nombre.
            .replace(
              /\[([^\]\n]+)\]\(\s*(<[^>\n]*>|[^)\s]+)\s*\)/g,
              (link, label: string, to: string) => {
                const target = to.replace(/^<|>$/g, '');
                return isWebLink(target) ? link : code(linkLabel(label));
              },
            )
            // «@alguien» avisaría a esa persona; como código, no.
            .replace(/(?<![\w`/.@])@[a-z\d](?:[\w./-]*\w)?/gi, (name) => code(name)),
    )
    .join('');
}
