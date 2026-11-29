import { useEffect, useRef, useState } from 'react';
import Editor from '#client/editor/shell/Editor';
import { EditorViewProvider, useEditorViewActions, useZoomPath } from '#client/editor/view/EditorViewProvider';
import { APP_TITLE, formatNavigationLabel } from '#client/ui/navigation-label';
import { workspaceRoom } from '#platform/net/workspace-room';
import { DocumentMenu } from '../document/DocumentMenu';
import DocumentToolbar from '../document/DocumentToolbar';
import { useDocumentDialogs } from '../document/useDocumentDialogs';
import type { WorkspaceEntry } from './use-workspaces';

/** A workspace's document in the editor, joined to the workspace's room, whose hub saves it to the file. */
export function WorkspaceDocumentView({
  workspace,
  onClose,
}: {
  workspace: WorkspaceEntry;
  onClose: () => void;
}) {
  // Workspaces have no routes yet, so zoom lives in this view.
  const [zoomNoteId, setZoomNoteId] = useState<string | null>(null);
  return (
    <EditorViewProvider docId={workspace.getId()} onZoomNoteIdChange={(noteId) => setZoomNoteId(noteId)} zoomNoteId={zoomNoteId}>
      <WorkspaceDocument onClose={onClose} workspace={workspace} zoomed={zoomNoteId !== null} />
    </EditorViewProvider>
  );
}

function WorkspaceDocument({ workspace, zoomed, onClose }: { workspace: WorkspaceEntry; zoomed: boolean; onClose: () => void }) {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const [statusHost, setStatusHost] = useState<HTMLDivElement | null>(null);
  const { requestZoomNoteId } = useEditorViewActions();
  const zoomPath = useZoomPath();
  const { documentDialog, openDelete, openRename, openShare } = useDocumentDialogs(headingRef, onClose);
  const id = workspace.getId();
  const name = workspace.getText();
  const label = formatNavigationLabel(name);

  useEffect(() => {
    document.title = `${label} · ${APP_TITLE}`;
    return () => { document.title = APP_TITLE; };
  }, [label]);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <div className="document-editor-shell" data-menu-target="header">
      <DocumentToolbar
        documentLabel={label}
        onSelectHome={onClose}
        onSelectNoteId={requestZoomNoteId}
        onStatusHostChange={setStatusHost}
        path={zoomPath}
        searchControl={null}
      />
      {!zoomed && (
        <div className="location-header">
          <div className="location-header-heading">
            <DocumentMenu label={name} note={workspace} onDelete={openDelete} onRename={openRename} onShare={openShare} />
            <h1 className="location-header-title" ref={headingRef} tabIndex={-1}>
              {formatNavigationLabel(name, Number.POSITIVE_INFINITY)}
            </h1>
          </div>
        </div>
      )}
      <div className="document-editor-pane">
        <Editor key={id} docId={id} room={workspaceRoom(id)} onSelectHome={onClose} statusPortalRoot={statusHost} />
      </div>
      {documentDialog}
    </div>
  );
}
