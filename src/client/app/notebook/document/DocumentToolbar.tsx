import type { ReactNode } from 'react';

export default function DocumentToolbar({
  editingToolbarHidden = false,
  onEditingToolbarHostChange,
  onStatusHostChange,
  keyboardReference,
  shareControl,
  searchControl,
}: {
  editingToolbarHidden?: boolean;
  keyboardReference?: ReactNode;
  onEditingToolbarHostChange?: (host: HTMLDivElement | null) => void;
  onStatusHostChange: (host: HTMLDivElement | null) => void;
  shareControl?: ReactNode;
  searchControl: ReactNode;
}) {
  return (
    <header className="document-header">
      <div
        className="document-header-editing"
        ref={onEditingToolbarHostChange}
        style={{ visibility: editingToolbarHidden ? 'hidden' : undefined }}
      />
      <div className="document-header-actions">
        {searchControl}
        <div className="document-header-status" ref={onStatusHostChange} />
        {keyboardReference}
        {shareControl}
      </div>
    </header>
  );
}
