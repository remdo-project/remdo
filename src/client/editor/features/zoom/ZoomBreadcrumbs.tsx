import styles from './ZoomBreadcrumbs.module.css';
import type { NotePathItem } from '#client/editor/outline/note-traversal';
import { formatNavigationLabel } from '#client/ui/navigation-label';

interface ZoomBreadcrumbsProps {
  className?: string;
  docLabel: string;
  path: NotePathItem[];
  onSelectHome?: () => void;
  onSelectNoteId: (noteId: string | null) => void;
  /** Shows the current note, which otherwise only assistive technology reads, while its heading is hidden. */
  showCurrent?: boolean;
  zoomed: boolean;
}

export function ZoomBreadcrumbs({ className, docLabel, path, onSelectHome, onSelectNoteId, showCurrent = false, zoomed }: ZoomBreadcrumbsProps) {
  const current = path.at(-1);
  if (!zoomed && !onSelectHome) return null;
  return (
    <nav aria-label="Breadcrumb" className={className ? `${styles.breadcrumbs} ${className}` : styles.breadcrumbs} data-zoom-breadcrumbs>
      <ol className={styles.list}>
        {onSelectHome ? (
          <li>
            <button
              type="button"
              className={styles.crumbButton}
              data-zoom-crumb="home"
              onClick={onSelectHome}
            >
              Home
            </button>
          </li>
        ) : null}
        {zoomed ? (
          <li>
            <button
              type="button"
              className={styles.crumbButton}
              data-zoom-crumb="document"
              onClick={() => onSelectNoteId(null)}
            >
              {formatNavigationLabel(docLabel)}
            </button>
          </li>
        ) : null}
        {path.slice(0, -1).map(item => (
          <li key={item.noteId}>
            <button
              type="button"
              className={styles.crumbButton}
              data-zoom-crumb="ancestor"
              onClick={() => onSelectNoteId(item.noteId)}
            >
              {formatNavigationLabel(item.label)}
            </button>
          </li>
        ))}
        {current ? (
          <li className={showCurrent ? undefined : styles.hiddenCrumb}>
            <span aria-current="page" data-zoom-crumb="current">{formatNavigationLabel(current.label)}</span>
          </li>
        ) : null}
      </ol>
    </nav>
  );
}
