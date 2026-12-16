import { z } from 'zod';

/**
 * El navegador de la app: para ver tu proyecto mientras lo desarrollas
 * (localhost) y señalar en él lo que quieres cambiar. Solo abre direcciones
 * locales: una web de fuera se abre en tu navegador de siempre. Todo lo que
 * cruza el IPC se valida aquí, en los dos lados.
 */

/** ¿Es una dirección de tu propio ordenador? */
export function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '::1' ||
    host === '0.0.0.0' ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
  );
}

/** ¿Puede abrirla el navegador de la app? Solo http(s) a tu ordenador. */
export function isLocalUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return (url.protocol === 'http:' || url.protocol === 'https:') && isLocalHost(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Lo que escribes en la barra, como dirección completa: «5173» →
 * http://localhost:5173/, «localhost:3000/ajustes» → http://localhost:3000/ajustes.
 * null si no es local (esa se abre fuera) o no se entiende.
 */
export function normalizeUrl(input: string): string | null {
  const text = input.trim();
  if (!text || text.length > 2000) return null;
  if (/^\d{1,5}$/.test(text)) {
    const port = Number(text);
    return port >= 1 && port <= 65_535 ? `http://localhost:${port}/` : null;
  }
  if (/^:\d{1,5}(\/.*)?$/.test(text)) return normalizeUrl(`localhost${text}`);
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`;
  try {
    const url = new URL(withScheme);
    return isLocalUrl(url.href) ? url.href : null;
  } catch {
    return null;
  }
}

/** La dirección de un puerto abierto. */
export const portUrl = (port: number) => `http://localhost:${port}/`;

/** Lo que la ventana necesita saber del navegador para pintar su barra. */
export const BrowserStateSchema = z.object({
  url: z.string().max(2000),
  title: z.string().max(300),
  loading: z.boolean(),
  canGoBack: z.boolean(),
  canGoForward: z.boolean(),
  /** Por qué no se ha podido abrir (no responde, no es local…); null si va bien. */
  error: z.string().max(300).nullable(),
});
export type BrowserState = z.infer<typeof BrowserStateSchema>;

/** Dónde está el hueco del navegador en la ventana, en píxeles. */
export const BrowserBoundsSchema = z.object({
  x: z.number().int().min(0).max(20_000),
  y: z.number().int().min(0).max(20_000),
  width: z.number().int().min(0).max(20_000),
  height: z.number().int().min(0).max(20_000),
});
export type BrowserBounds = z.infer<typeof BrowserBoundsSchema>;

export const BrowserActionSchema = z.enum(['atras', 'adelante', 'recargar', 'parar']);
export type BrowserAction = z.infer<typeof BrowserActionSchema>;

const RectSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().nonnegative(),
  height: z.number().finite().nonnegative(),
});

/** Un elemento de la página, como lo cuenta el selector: lo justo para encontrarlo en el código. */
export const PickedElementSchema = z.object({
  /** Un selector CSS corto que lo encuentra («form.login > button.primary»). */
  selector: z.string().max(300),
  tag: z.string().max(40),
  /** Su texto visible, recortado. */
  text: z.string().max(200),
  /** Su HTML, recortado. */
  html: z.string().max(800),
});
export type PickedElement = z.infer<typeof PickedElementSchema>;

/** Lo que devuelve el selector de la página: un elemento (clic) o una zona (arrastre). */
export const PickedSchema = z.object({
  kind: z.enum(['elemento', 'zona']),
  url: z.string().max(2000),
  rect: RectSchema,
  viewport: z.object({ width: z.number().positive(), height: z.number().positive() }),
  /** El elemento elegido, o los que caen dentro de la zona (los de más fuera, hasta 5). */
  elements: z.array(PickedElementSchema).max(5),
});
export type Picked = z.infer<typeof PickedSchema>;

/** Una selección lista para pedir un cambio: lo elegido y su captura, para que veas qué es. */
export const SelectionSchema = PickedSchema.extend({
  /** Miniatura en PNG de lo elegido. Solo la ves tú: al profesor le llega texto. */
  image: z
    .string()
    .max(2_000_000)
    .regex(/^data:image\/png;base64,[A-Za-z0-9+/=]*$/)
    .nullable(),
});
export type Selection = z.infer<typeof SelectionSchema>;

/**
 * La zona de la página que hay que capturar: la elegida con un poco de margen
 * y sin salirse de lo que se ve. null si queda vacía.
 */
export function captureRect(picked: Picked, margin = 4): BrowserBounds | null {
  const { rect, viewport } = picked;
  const x = Math.max(0, Math.floor(rect.x - margin));
  const y = Math.max(0, Math.floor(rect.y - margin));
  const right = Math.min(viewport.width, Math.ceil(rect.x + rect.width + margin));
  const bottom = Math.min(viewport.height, Math.ceil(rect.y + rect.height + margin));
  if (right - x < 1 || bottom - y < 1) return null;
  return { x, y, width: right - x, height: bottom - y };
}

/** Cómo se nombra lo elegido en una línea: «button.primary «Guardar»» o «zona de 320×180 px». */
export function selectionLabel(
  selection: Picked,
  words: { area: (w: number, h: number) => string },
): string {
  if (selection.kind === 'zona') {
    return words.area(Math.round(selection.rect.width), Math.round(selection.rect.height));
  }
  const [first] = selection.elements;
  if (!first)
    return words.area(Math.round(selection.rect.width), Math.round(selection.rect.height));
  return first.text ? `${first.selector} «${oneLine(first.text, 60)}»` : first.selector;
}

const oneLine = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** Los textos con los que se cuenta la selección al profesor, en el idioma de la app. */
export interface SelectionWords {
  element: (url: string) => string;
  area: (url: string, width: number, height: number) => string;
  inside: string;
}

/**
 * El mensaje para el profesor: lo que pides, tal cual, y debajo dónde está
 * en la página (dirección, selector, texto y HTML recortado). Solo texto: una
 * imagen gastaría muchos más tokens, y con el selector y el HTML el profesor
 * encuentra el código con una búsqueda. Va literal en el encargo del alumno.
 */
export function selectionPrompt(request: string, selection: Picked, words: SelectionWords): string {
  const lines = [request.trim(), ''];
  const { width, height } = selection.rect;
  lines.push(
    selection.kind === 'zona'
      ? words.area(selection.url, Math.round(width), Math.round(height))
      : words.element(selection.url),
  );
  if (selection.kind === 'zona' && selection.elements.length > 0) lines.push(words.inside);
  for (const element of selection.elements) {
    const text = element.text ? ` «${oneLine(element.text, 120)}»` : '';
    lines.push(`- \`${element.selector}\`${text}`);
    if (element.html) lines.push(`  \`${oneLine(element.html, 400).replace(/`/g, "'")}\``);
  }
  return lines.join('\n');
}
