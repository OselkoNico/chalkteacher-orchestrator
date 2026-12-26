import type { Locator } from '@playwright/test';

export interface TextContrast {
  text: string;
  /** Dónde está: la etiqueta y su clase. */
  where: string;
  ratio: number;
  /** Lo que pide WCAG AA: 4,5, o 3 si la letra es grande. */
  needed: number;
}

/**
 * Mide el contraste de cada texto visible con los colores que el navegador ha
 * calculado, sobre el fondo real: compone todas las capas (transparencias,
 * opacidades y degradados) desde la página hasta la letra. De un degradado se
 * queda con el color que peor contrasta. Los controles desactivados no cuentan.
 */
export function measureContrast(root: Locator): Promise<TextContrast[]> {
  return root.evaluate((start) => {
    type Color = [number, number, number, number];
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const pen = canvas.getContext('2d', { willReadFrequently: true });
    if (!pen) throw new Error('Sin canvas');
    const known = new Map<string, Color>();
    /** Cualquier color de CSS (oklch, color-mix…) en sRGB. */
    const read = (css: string): Color => {
      let color = known.get(css);
      if (!color) {
        pen.clearRect(0, 0, 1, 1);
        pen.fillStyle = css;
        pen.fillRect(0, 0, 1, 1);
        const [r = 0, g = 0, b = 0, a = 0] = pen.getImageData(0, 0, 1, 1).data;
        color = [r, g, b, a / 255];
        known.set(css, color);
      }
      return color;
    };
    const over = (top: Color, below: Color, opacity = 1): Color => {
      const a = top[3] * opacity;
      const mix = (i: 0 | 1 | 2) => top[i] * a + below[i] * (1 - a);
      return [mix(0), mix(1), mix(2), 1];
    };
    const light = ([r, g, b]: Color) => {
      const line = (v: number) =>
        v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4;
      return 0.2126 * line(r) + 0.7152 * line(g) + 0.0722 * line(b);
    };
    const contrast = (a: Color, b: Color) => {
      const [x, y] = [light(a), light(b)];
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };
    /** Los fondos posibles de un elemento: el color y, encima, cada tono de su degradado. */
    const layers = (style: CSSStyleDeclaration, below: Color): Color[] => {
      let found = [over(read(style.backgroundColor), below)];
      // Del último al primero: el primero es el que queda encima.
      for (const image of style.backgroundImage.split(/,\s*(?=[a-z-]+-gradient\()/).reverse()) {
        const tones = image.match(/(?:rgba?|oklch|oklab|color|hsla?)\([^()]*\)/g);
        if (tones) found = found.flatMap((base) => tones.map((tone) => over(read(tone), base)));
      }
      return found;
    };

    /** El contraste peor entre la letra y su fondo, con las opacidades de sus padres. */
    const worst = (chain: Element[], ink: Color) => {
      const paint = (i: number, below: Color): { letter: Color; back: Color }[] => {
        const element = chain[i];
        if (!element) return [{ letter: over(ink, below), back: below }];
        const style = getComputedStyle(element);
        const opacity = Number(style.opacity);
        return layers(style, below).flatMap((base) =>
          paint(i + 1, base).map(({ letter, back }) => ({
            letter: over(letter, below, opacity),
            back: over(back, below, opacity),
          })),
        );
      };
      return Math.min(
        ...paint(0, [255, 255, 255, 1]).map(({ letter, back }) => contrast(letter, back)),
      );
    };

    const results: { text: string; where: string; ratio: number; needed: number }[] = [];
    const walker = document.createTreeWalker(start, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim();
      const parent = node.parentElement;
      if (!text || !parent || parent.closest(':disabled, svg, [aria-hidden="true"]')) continue;
      if (!parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      // Los emojis llevan su propio color.
      if (!/[\p{L}\p{N}]/u.test(text)) continue;
      const style = getComputedStyle(parent);
      const chain: Element[] = [];
      for (let e: Element | null = parent; e; e = e.parentElement) chain.unshift(e);
      const size = parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      results.push({
        text: text.slice(0, 60),
        where: `${parent.tagName.toLowerCase()}.${parent.className}`,
        ratio: Math.floor(worst(chain, read(style.color)) * 100) / 100,
        needed: large ? 3 : 4.5,
      });
    }
    return results;
  });
}
