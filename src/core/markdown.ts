/**
 * Un markdown mínimo para los informes de los alumnos reales: títulos,
 * párrafos, listas, tablas, bloques de código, negrita, cursiva, código y
 * enlaces. Devuelve una estructura que la interfaz pinta con React, sin HTML
 * crudo: nada de lo que escriba un alumno puede acabar como etiqueta.
 */

export type Inline =
  | { kind: 'texto'; text: string }
  | { kind: 'negrita'; children: Inline[] }
  | { kind: 'cursiva'; children: Inline[] }
  | { kind: 'codigo'; text: string }
  | { kind: 'enlace'; children: Inline[]; target: string };

export type Block =
  | { kind: 'titulo'; level: number; children: Inline[] }
  | { kind: 'parrafo'; children: Inline[] }
  | { kind: 'lista'; ordered: boolean; items: Inline[][] }
  | { kind: 'tabla'; head: Inline[][]; rows: Inline[][][] }
  | { kind: 'codigo'; text: string }
  | { kind: 'separador' };

const FENCE = /^\s*```/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';

    if (!line.trim()) {
      i += 1;
      continue;
    }

    if (FENCE.test(line)) {
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !FENCE.test(lines[i] ?? '')) code.push(lines[i++] ?? '');
      i += 1;
      blocks.push({ kind: 'codigo', text: code.join('\n') });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({
        kind: 'titulo',
        level: heading[1]?.length ?? 1,
        children: parseInline(heading[2] ?? ''),
      });
      i += 1;
      continue;
    }

    if (RULE.test(line)) {
      blocks.push({ kind: 'separador' });
      i += 1;
      continue;
    }

    if (line.includes('|') && TABLE_SEPARATOR.test(lines[i + 1] ?? '')) {
      const head = cells(line);
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && (lines[i] ?? '').includes('|') && (lines[i] ?? '').trim()) {
        rows.push(cells(lines[i] ?? ''));
        i += 1;
      }
      blocks.push({ kind: 'tabla', head, rows });
      continue;
    }

    const ordered = NUMBERED.test(line);
    if (ordered || BULLET.test(line)) {
      const pattern = ordered ? NUMBERED : BULLET;
      const items: Inline[][] = [];
      while (i < lines.length) {
        const match = pattern.exec(lines[i] ?? '');
        if (!match) break;
        let text = match[1] ?? '';
        i += 1;
        // Las líneas sangradas que siguen son parte del mismo punto.
        while (
          i < lines.length &&
          /^\s{2,}\S/.test(lines[i] ?? '') &&
          !pattern.test(lines[i] ?? '')
        ) {
          text += ` ${(lines[i] ?? '').trim()}`;
          i += 1;
        }
        items.push(parseInline(text));
      }
      blocks.push({ kind: 'lista', ordered, items });
      continue;
    }

    const paragraph: string[] = [];
    while (i < lines.length && (lines[i] ?? '').trim() && !startsBlock(lines, i)) {
      paragraph.push((lines[i] ?? '').trim());
      i += 1;
    }
    blocks.push({ kind: 'parrafo', children: parseInline(paragraph.join(' ')) });
  }
  return blocks;
}

function startsBlock(lines: string[], i: number): boolean {
  const line = lines[i] ?? '';
  return (
    FENCE.test(line) ||
    HEADING.test(line) ||
    RULE.test(line) ||
    BULLET.test(line) ||
    NUMBERED.test(line) ||
    (line.includes('|') && TABLE_SEPARATOR.test(lines[i + 1] ?? ''))
  );
}

function cells(line: string): Inline[][] {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  // Una barra dentro de `código` no separa celdas.
  const parts: string[] = [];
  let current = '';
  let inCode = false;
  for (const char of row) {
    if (char === '`') inCode = !inCode;
    if (char === '|' && !inCode && !current.endsWith('\\')) {
      parts.push(current);
      current = '';
    } else current += char;
  }
  parts.push(current);
  return parts.map((cell) => parseInline(cell.trim().replace(/\\\|/g, '|')));
}

const INLINE =
  /`([^`]+)`|\*\*(.+?)\*\*|__(.+?)__|\[([^\]]+)\]\(\s*(<[^>]*>|[^)\s]+)\s*\)|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\w)|(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)/g;

export function parseInline(source: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const match of source.matchAll(INLINE)) {
    const at = match.index;
    if (at > last) out.push({ kind: 'texto', text: source.slice(last, at) });
    const [, code, bold1, bold2, linkText, linkTarget, italic1, italic2] = match;
    if (code !== undefined) out.push({ kind: 'codigo', text: code });
    else if (bold1 !== undefined || bold2 !== undefined)
      out.push({ kind: 'negrita', children: parseInline(bold1 ?? bold2 ?? '') });
    else if (linkText !== undefined)
      out.push({
        kind: 'enlace',
        children: parseInline(linkText),
        target: (linkTarget ?? '').replace(/^<|>$/g, ''),
      });
    else out.push({ kind: 'cursiva', children: parseInline(italic1 ?? italic2 ?? '') });
    last = at + match[0].length;
  }
  if (last < source.length) out.push({ kind: 'texto', text: source.slice(last) });
  return out;
}

/**
 * Cómo se enseña el destino de un enlace. Los archivos quedan relativos al
 * repositorio aunque el informe traiga la carpeta de trabajo de la tarea.
 */
export function linkLabel(target: string): string {
  return target.replace(/^file:\/\//, '').replace(/^.*\/worktrees\/[0-9a-f]{12}\/T\d{1,6}\//, '');
}

export function isWebLink(target: string): boolean {
  return /^https?:\/\//i.test(target);
}
