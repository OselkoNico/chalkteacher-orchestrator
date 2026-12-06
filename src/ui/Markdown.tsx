import { createContext, use, useMemo, type ReactNode } from 'react';
import { isWebLink, linkLabel, parseMarkdown, type Block, type Inline } from '../core/markdown';
import styles from './Markdown.module.css';

type OpenFile = ((path: string) => void) | undefined;
const OpenFileContext = createContext<OpenFile>(undefined);

/**
 * El informe de un alumno, con su formato. Todo se pinta como elementos de
 * React: no se inyecta HTML. Los enlaces web no navegan (la app no sale de
 * su ventana); los de archivos enseñan su ruta en el repositorio y lo abren.
 */
export function Markdown({
  text,
  className,
  onOpenFile,
}: {
  text: string;
  className?: string;
  /** Si se da, los enlaces a archivos abren el archivo del repositorio. */
  onOpenFile?: (path: string) => void;
}) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return (
    <OpenFileContext.Provider value={onOpenFile}>
      <div className={className ? `${styles.md} ${className}` : styles.md}>
        {blocks.map((block, i) => (
          <BlockView key={i} block={block} />
        ))}
      </div>
    </OpenFileContext.Provider>
  );
}

function BlockView({ block }: { block: Block }) {
  switch (block.kind) {
    case 'titulo': {
      // Dentro de un panel, los títulos del informe nunca compiten con los de la app.
      const Tag = block.level <= 2 ? 'h4' : 'h5';
      return (
        <Tag className={styles.heading}>
          <Inlines nodes={block.children} />
        </Tag>
      );
    }
    case 'parrafo':
      return (
        <p>
          <Inlines nodes={block.children} />
        </p>
      );
    case 'lista': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag className={styles.list}>
          {block.items.map((item, i) => (
            <li key={i}>
              <Inlines nodes={item} />
            </li>
          ))}
        </Tag>
      );
    }
    case 'tabla':
      return (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                {block.head.map((cell, i) => (
                  <th key={i}>
                    <Inlines nodes={cell} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, c) => (
                    <td key={c} data-label={plain(block.head[c] ?? [])}>
                      <Inlines nodes={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'codigo':
      return <pre className={styles.pre}>{block.text}</pre>;
    case 'separador':
      return <hr className={styles.rule} />;
  }
}

/** El texto de una celda de cabecera, para repetirlo en cada fila cuando la tabla se apila. */
function plain(nodes: Inline[]): string {
  return nodes
    .map((node) => ('text' in node ? node.text : plain(node.children)))
    .join('')
    .trim();
}

function Inlines({ nodes }: { nodes: Inline[] }): ReactNode {
  return nodes.map((node, i) => <InlineView key={i} node={node} />);
}

function InlineView({ node }: { node: Inline }): ReactNode {
  const openFile = use(OpenFileContext);
  switch (node.kind) {
    case 'texto':
      return node.text;
    case 'codigo':
      return <code className={styles.code}>{node.text}</code>;
    case 'negrita':
      return (
        <strong>
          <Inlines nodes={node.children} />
        </strong>
      );
    case 'cursiva':
      return (
        <em>
          <Inlines nodes={node.children} />
        </em>
      );
    case 'enlace': {
      const label = linkLabel(node.target);
      if (isWebLink(node.target) || !openFile) {
        return (
          <span className={styles.link} title={label}>
            <Inlines nodes={node.children} />
            {!isWebLink(node.target) && <code className={styles.path}>{label}</code>}
          </span>
        );
      }
      return (
        <button
          type="button"
          className={styles.fileLink}
          title={`Abrir ${label}`}
          onClick={() => openFile(label)}
        >
          <Inlines nodes={node.children} />
          <code className={styles.path}>{label}</code>
        </button>
      );
    }
  }
}
