import { useEffect } from 'react';
import type { NotePathItem } from '#client/editor/view/app-surface';
import { APP_TITLE, formatNavigationLabel } from '#client/ui/navigation-label';

export function useNotebookPageTitle(label: string, zoomPath: readonly NotePathItem[]): void {
  const titleItem = zoomPath.at(-1) ?? null;
  const pageTitle = titleItem
    ? `${formatNavigationLabel(titleItem.label)} · ${label} · ${APP_TITLE}`
    : `${label} · ${APP_TITLE}`;

  useEffect(() => {
    document.title = pageTitle;
    return () => { document.title = APP_TITLE; };
  }, [pageTitle]);
}
