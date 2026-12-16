import { describe, expect, it } from 'vitest';
import {
  captureRect,
  isLocalUrl,
  normalizeUrl,
  SelectionSchema,
  selectionLabel,
  selectionPrompt,
  type Picked,
} from './browser';

const words = {
  element: (url: string) => `En ${url}, elemento:`,
  area: (url: string, w: number, h: number) => `En ${url}, zona de ${w}×${h}.`,
  inside: 'Dentro:',
};

const button: Picked = {
  kind: 'elemento',
  url: 'http://localhost:5173/ajustes',
  rect: { x: 10.4, y: 20.6, width: 100, height: 30 },
  viewport: { width: 800, height: 600 },
  elements: [
    {
      selector: 'form.login > button.primary',
      tag: 'button',
      text: 'Guardar',
      html: '<button class="primary">Guardar</button>',
    },
  ],
};

describe('direcciones del navegador', () => {
  it('solo abre direcciones de tu ordenador', () => {
    expect(isLocalUrl('http://localhost:5173/')).toBe(true);
    expect(isLocalUrl('https://app.localhost/x')).toBe(true);
    expect(isLocalUrl('http://127.0.0.1:8080')).toBe(true);
    expect(isLocalUrl('http://[::1]:3000/')).toBe(true);
    expect(isLocalUrl('https://example.com')).toBe(false);
    expect(isLocalUrl('http://localhost.example.com')).toBe(false);
    expect(isLocalUrl('file:///etc/passwd')).toBe(false);
    expect(isLocalUrl('javascript:alert(1)')).toBe(false);
    expect(isLocalUrl('http://192.168.1.4:5173')).toBe(false);
  });

  it('entiende lo que escribes en la barra', () => {
    expect(normalizeUrl('5173')).toBe('http://localhost:5173/');
    expect(normalizeUrl(':3000/ajustes')).toBe('http://localhost:3000/ajustes');
    expect(normalizeUrl('localhost:3000/ajustes')).toBe('http://localhost:3000/ajustes');
    expect(normalizeUrl('  https://127.0.0.1:8443/a?b=1 ')).toBe('https://127.0.0.1:8443/a?b=1');
    expect(normalizeUrl('99999')).toBeNull();
    expect(normalizeUrl('github.com')).toBeNull();
    expect(normalizeUrl('file:///Users/osel')).toBeNull();
    expect(normalizeUrl('')).toBeNull();
  });
});

describe('lo señalado', () => {
  it('captura la zona con margen y sin salirse de la página', () => {
    expect(captureRect(button)).toEqual({ x: 6, y: 16, width: 109, height: 39 });
    const edge: Picked = { ...button, rect: { x: 780, y: -10, width: 100, height: 50 } };
    expect(captureRect(edge)).toEqual({ x: 776, y: 0, width: 24, height: 44 });
    const outside: Picked = { ...button, rect: { x: 900, y: 0, width: 10, height: 10 } };
    expect(captureRect(outside)).toBeNull();
  });

  it('se nombra en una línea', () => {
    const area = (w: number, h: number) => `zona de ${w}×${h} px`;
    expect(selectionLabel(button, { area })).toBe('form.login > button.primary «Guardar»');
    expect(selectionLabel({ ...button, kind: 'zona' }, { area })).toBe('zona de 100×30 px');
  });

  it('el mensaje al profesor lleva tu petición tal cual y dónde está', () => {
    const prompt = selectionPrompt('  Que diga «Guardar cambios»  ', button, words);
    expect(prompt).toBe(
      [
        'Que diga «Guardar cambios»',
        '',
        'En http://localhost:5173/ajustes, elemento:',
        '- `form.login > button.primary` «Guardar»',
        '  `<button class="primary">Guardar</button>`',
      ].join('\n'),
    );
  });

  it('una zona cuenta los elementos que tiene dentro y no rompe el código con comillas', () => {
    const zone: Picked = {
      ...button,
      kind: 'zona',
      rect: { x: 0, y: 0, width: 320.2, height: 180.7 },
      elements: [
        { selector: 'h1', tag: 'h1', text: 'Hola\n  mundo', html: '<h1>`x`</h1>' },
        { selector: 'p', tag: 'p', text: '', html: '' },
      ],
    };
    const prompt = selectionPrompt('Más aire', zone, words);
    expect(prompt).toContain('En http://localhost:5173/ajustes, zona de 320×181.');
    expect(prompt).toContain("Dentro:\n- `h1` «Hola mundo»\n  `<h1>'x'</h1>`\n- `p`");
  });

  it('la miniatura solo puede ser un PNG en data:', () => {
    const base = { ...button, image: null };
    expect(SelectionSchema.safeParse(base).success).toBe(true);
    expect(
      SelectionSchema.safeParse({ ...base, image: 'data:image/png;base64,iVBORw0KGgo=' }).success,
    ).toBe(true);
    expect(SelectionSchema.safeParse({ ...base, image: 'https://x.test/a.png' }).success).toBe(
      false,
    );
    expect(
      SelectionSchema.safeParse({ ...base, image: 'data:text/html;base64,PHNjcmlwdD4=' }).success,
    ).toBe(false);
  });
});
