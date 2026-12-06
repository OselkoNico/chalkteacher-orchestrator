import { useEffect, useRef } from 'react';
import { basicSetup } from 'codemirror';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { unifiedMergeView } from '@codemirror/merge';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import styles from './CodeEditor.module.css';

/**
 * El editor de la columna central, con CodeMirror 6: ligero (sin workers ni
 * eval) y modular. Va dentro de un shadow root: así CodeMirror pone sus
 * estilos con hojas «adoptadas» en vez de etiquetas <style>, que la CSP
 * estricta de la app (style-src 'self') bloquearía. Con «original»
 * enseña los cambios respecto al último commit dentro del mismo editor, y se
 * puede seguir editando. React solo lo monta; CodeMirror lleva su estado.
 */
interface Props {
  /** Para otro archivo, quien lo usa le pone otra «key» y se crea uno nuevo. */
  path: string;
  content: string;
  /** Cómo estaba en el último commit; con él se ven los cambios. null: sin diff. */
  original: string | null;
  readOnly: boolean;
  onChange: (text: string) => void;
  onSave: () => void;
}

export function CodeEditor({ path, content, original, readOnly, onChange, onSave }: Props) {
  const host = useRef<HTMLDivElement>(null);
  // Las funciones más recientes, sin tener que recrear el editor en cada pintado.
  const handlers = useRef({ onChange, onSave });
  useEffect(() => {
    handlers.current = { onChange, onSave };
  });
  // El texto que lleva el editor, para no perderlo al pasar de «Editar» a «Cambios».
  const text = useRef(content);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    // En modo estricto React monta dos veces: el shadow root solo se crea una.
    const shadow = element.shadowRoot ?? element.attachShadow({ mode: 'open' });
    const view = new EditorView({
      root: shadow,
      parent: shadow,
      state: EditorState.create({
        doc: text.current,
        extensions: [
          keymap.of([
            {
              key: 'Mod-s',
              preventDefault: true,
              run: () => {
                handlers.current.onSave();
                return true;
              },
            },
          ]),
          basicSetup,
          languageFor(path),
          chalkTheme,
          syntaxHighlighting(chalkHighlight),
          SPANISH,
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
          EditorView.contentAttributes.of({ 'aria-label': `Contenido de ${path}` }),
          EditorView.updateListener.of((update) => {
            if (!update.docChanged) return;
            text.current = update.state.doc.toString();
            handlers.current.onChange(text.current);
          }),
          original === null
            ? []
            : unifiedMergeView({
                original,
                mergeControls: false,
                gutter: true,
                collapseUnchanged: { margin: 3, minSize: 8 },
              }),
        ],
      }),
    });
    return () => view.destroy();
  }, [path, original, readOnly]);

  return <div ref={host} className={styles.editor} data-testid="editor-archivo" />;
}

/** El resaltado según la extensión; lo que no conoce va como texto plano. */
function languageFor(path: string): Extension {
  const ext = path.split('.').at(-1)?.toLowerCase() ?? '';
  if (['ts', 'mts', 'cts'].includes(ext)) return javascript({ typescript: true });
  if (ext === 'tsx') return javascript({ typescript: true, jsx: true });
  if (['js', 'mjs', 'cjs'].includes(ext)) return javascript();
  if (ext === 'jsx') return javascript({ jsx: true });
  if (ext === 'json') return json();
  if (ext === 'css') return css();
  if (['html', 'htm'].includes(ext)) return html();
  if (['md', 'markdown'].includes(ext)) return markdown();
  return [];
}

/** Tiza nocturna: grafito de fondo, tiza amarilla para el cursor y lo activo. */
const chalkTheme = EditorView.theme(
  {
    '&': {
      height: '100%',
      outline: 'none',
      color: 'var(--texto)',
      backgroundColor: 'var(--fondo)',
      fontSize: '13px',
    },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'var(--letra-mono)', lineHeight: '1.6' },
    '.cm-content': { caretColor: 'var(--tiza-amarilla)' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--tiza-amarilla)' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
      backgroundColor: 'rgb(244 224 122 / 18%)',
    },
    '.cm-activeLine': { backgroundColor: 'rgb(226 236 228 / 4%)' },
    '.cm-gutters': {
      backgroundColor: 'var(--barra)',
      color: 'var(--texto-tenue)',
      borderRight: '1px solid var(--linea)',
    },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--texto-suave)' },
    '.cm-foldPlaceholder': {
      backgroundColor: 'var(--superficie-2)',
      border: '1px solid var(--linea-2)',
      color: 'var(--texto-suave)',
    },
    '.cm-matchingBracket': { backgroundColor: 'rgb(244 224 122 / 16%)', outline: 'none' },
    '.cm-searchMatch': { backgroundColor: 'rgb(159 211 242 / 22%)' },
    '.cm-panels': { backgroundColor: 'var(--superficie)', color: 'var(--texto)' },
    '.cm-panels-bottom': { borderTop: '1px solid var(--linea-2)' },
    '.cm-tooltip': {
      backgroundColor: 'var(--superficie-2)',
      border: '1px solid var(--linea-2)',
      color: 'var(--texto)',
    },
    // Lo añadido, en verde tiza; lo quitado, en rosa tiza.
    '.cm-changedLine': { backgroundColor: 'rgb(143 220 170 / 8%)' },
    '.cm-changedText': { background: 'rgb(143 220 170 / 22%)' },
    '.cm-deletedChunk': { backgroundColor: 'rgb(242 167 181 / 9%)' },
    '.cm-deletedChunk .cm-deletedText': { background: 'rgb(242 167 181 / 25%)' },
    '.cm-changeGutter': { width: '3px', paddingLeft: '1px' },
    '.cm-changedLineGutter': { background: 'var(--tiza-verde)' },
    '.cm-deletedLineGutter': { background: 'var(--tiza-rosa)' },
    '.cm-collapsedLines': {
      color: 'var(--texto-suave)',
      background: 'var(--superficie)',
      fontFamily: 'var(--letra)',
    },
  },
  { dark: true },
);

const chalkHighlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier], color: 'var(--tiza-rosa)' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: 'var(--tiza-verde)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: 'var(--tiza-amarilla)' },
  { tag: [tags.comment, tags.meta], color: 'var(--texto-tenue)', fontStyle: 'italic' },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    color: 'var(--tiza-azul)',
  },
  { tag: [tags.typeName, tags.className, tags.tagName], color: 'var(--tiza-amarilla)' },
  { tag: [tags.propertyName, tags.attributeName], color: 'var(--tiza)' },
  { tag: tags.heading, color: 'var(--tiza-amarilla)', fontWeight: '600' },
  { tag: tags.link, color: 'var(--tiza-azul)', textDecoration: 'underline' },
  { tag: tags.invalid, color: 'var(--tiza-rosa)' },
]);

/** Los textos de CodeMirror que se ven (buscar, plegar, cambios), en español. */
const SPANISH = EditorState.phrases.of({
  Find: 'Buscar',
  Replace: 'Reemplazar',
  next: 'siguiente',
  previous: 'anterior',
  all: 'todas',
  'match case': 'mayúsculas',
  regexp: 'expresión regular',
  'by word': 'palabra entera',
  replace: 'reemplazar',
  'replace all': 'reemplazar todas',
  close: 'cerrar',
  'Go to line': 'Ir a la línea',
  go: 'ir',
  'Folded lines': 'Líneas plegadas',
  'Fold line': 'Plegar',
  'Unfold line': 'Desplegar',
  'folded code': 'código plegado',
  unfold: 'desplegar',
  '$ unchanged lines': '$ líneas sin cambios',
});
