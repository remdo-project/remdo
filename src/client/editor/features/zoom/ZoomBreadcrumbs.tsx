import styles from './ZoomBreadcrumbs.module.css';
import type { NotePathItem } from '#client/editor/outline/note-traversal';
import { formatNavigationLabel } from '#client/ui/navigation-label';

interface ZoomBreadcrumbsProps {
  className?: string;
  docLabel: string;
  path: NotePathItem[];
  onSelectHome?: () => void;
  onSelectNoteId: (noteId: string | null) => void;
}

export function ZoomBreadcrumbs({ className, docLabel, path, onSelectHome, onSelectNoteId }: ZoomBreadcrumbsProps) {
  const zoomed = path.length > 0;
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
      </ol>
    </nav>
  );
}
