import { useEffect, useRef, useState } from 'react';
import { useUserDataRuntime } from '#client/app/user-data/user-data';
import { IconMarkdown } from '@tabler/icons-react';
import { ToggleButton } from 'react-aria-components';
import { ActionTooltip } from '#client/ui/ActionTooltip';
import Editor from '#client/editor/shell/Editor';
import { EditorViewProvider, useEditorViewActions, useOpenDocument, useZoomPath } from '#client/editor/view/EditorViewProvider';
import { APP_TITLE, formatNavigationLabel } from '#client/ui/navigation-label';
import { workspaceRoom } from '#platform/net/workspace-room';
import { DocumentMenu } from '../document/DocumentMenu';
import DocumentToolbar from '../document/DocumentToolbar';
import { useDocumentDialogs } from '../document/useDocumentDialogs';
import { noteMenuTargetHandlers } from '../document/note-menu-target';
import { readNote } from './notes-api';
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
  const shellRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const [menuTarget, setMenuTarget] = useState<'header' | 'note'>('header');
  const [statusHost, setStatusHost] = useState<HTMLDivElement | null>(null);
  const [editingToolbarHost, setEditingToolbarHost] = useState<HTMLDivElement | null>(null);
  const [sourceHost, setSourceHost] = useState<HTMLDivElement | null>(null);
  const [sourceOpen, setSourceOpen] = useState(false);
  const { requestZoomNoteId } = useEditorViewActions();
  const { userId } = useUserDataRuntime();
  const zoomPath = useZoomPath();
  const openDocument = useOpenDocument();
  const { documentDialog, openDelete, openRename, openShare } = useDocumentDialogs(headingRef, onClose);
  const id = workspace.getId();
  const readReadme = async (signal: AbortSignal) => {
    const readme = await readNote(`${id}/README.md`, { depth: 0, content: true }, signal);
    // Text that isn't UTF-8 has no spelling to keep.
    return readme.contentEncoding === 'base64' ? '' : readme.content ?? '';
  };
  const sourceShown = sourceOpen && !zoomed;
  const name = workspace.getText();
  const label = formatNavigationLabel(name);
  const titleItem = zoomPath.at(-1) ?? null;
  const pageTitle = titleItem
    ? `${formatNavigationLabel(titleItem.label)} · ${label} · ${APP_TITLE}`
    : `${label} · ${APP_TITLE}`;

  const targetHeader = () => {
    if (!shellRef.current?.querySelector('[data-note-menu]')) setMenuTarget('header');
  };

  useEffect(() => {
    document.title = pageTitle;
    return () => { document.title = APP_TITLE; };
  }, [pageTitle]);

  return (
    <div className="document-editor-shell" data-menu-target={zoomed ? 'note' : menuTarget} ref={shellRef}>
      <DocumentToolbar
        documentLabel={label}
        onSelectHome={onClose}
        onSelectNoteId={requestZoomNoteId}
        onStatusHostChange={setStatusHost}
        path={zoomPath}
        searchControl={null}
      />
      {!zoomed && (
        <div className="location-header" onFocus={targetHeader} onPointerMove={targetHeader}>
          <div className="location-header-heading">
            <DocumentMenu
              label={label}
              note={workspace}
              onDelete={openDelete}
              onRename={openRename}
              onShare={openShare}
              view={openDocument?.view}
            />
            <h1 className="location-header-title" ref={headingRef} tabIndex={-1}>
              {formatNavigationLabel(name, Number.POSITIVE_INFINITY)}
            </h1>
          </div>
          <div className="location-header-toolbar" ref={setEditingToolbarHost} />
          <ActionTooltip label="Markdown source">
            <ToggleButton aria-label="Markdown source" className="workspace-source-toggle" isSelected={sourceOpen} onChange={setSourceOpen}>
              <IconMarkdown aria-hidden="true" size={18} />
            </ToggleButton>
          </ActionTooltip>
        </div>
      )}
      <div className={sourceShown ? 'workspace-document-split' : undefined}>
        <div
          className="document-editor-pane"
          {...noteMenuTargetHandlers(() => { setMenuTarget('note'); })}
        >
          <Editor
            key={id}
            docId={id}
            room={workspaceRoom(id)}
            accountId={userId}
            onSelectHome={onClose}
            statusPortalRoot={statusHost}
            editingToolbarPortalRoot={editingToolbarHost}
            markdownSource={sourceShown ? { loadSource: readReadme, portalRoot: sourceHost } : null}
          />
        </div>
        {sourceShown && <div className="workspace-document-source" ref={setSourceHost} />}
      </div>
      {documentDialog}
    </div>
  );
}
