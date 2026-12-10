import type { ReactNode } from 'react';
import { ZoomBreadcrumbs } from '#client/editor/view/app-surface';
import type { NotePathItem } from '#client/editor/view/app-surface';

export default function DocumentToolbar({
  documentLabel,
  onSelectHome,
  onSelectNoteId,
  onStatusHostChange,
  keyboardReference,
  shareControl,
  path,
  searchControl,
}: {
  documentLabel: string;
  keyboardReference?: ReactNode;
  shareControl?: ReactNode;
  /** Leads the breadcrumb with Home; absent for a visitor without one. */
  onSelectHome?: () => void;
  onSelectNoteId: (noteId: string | null) => void;
  onStatusHostChange: (host: HTMLDivElement | null) => void;
  path: NotePathItem[];
  searchControl: ReactNode;
}) {
  return (
    <header className="document-header">
      <div className="document-header-breadcrumbs">
        <ZoomBreadcrumbs
          docLabel={documentLabel}
          path={path}
          onSelectHome={onSelectHome}
          onSelectNoteId={onSelectNoteId}
        />
      </div>
      <div className="document-header-actions">
        {searchControl}
        <div className="document-header-status" ref={onStatusHostChange} />
        {keyboardReference}
        {shareControl}
      </div>
    </header>
  );
}
