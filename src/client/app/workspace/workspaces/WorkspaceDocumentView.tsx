import { useEffect, useMemo, useRef, useState } from 'react';
import { useUserDataRuntime } from '#client/app/user-data/user-data';
import { IconMarkdown, IconShare } from '@tabler/icons-react';
import { Button, ToggleButton, Tooltip, TooltipTrigger } from 'react-aria-components';
import { ActionTooltip } from '#client/ui/ActionTooltip';
import { Icon } from '#client/ui/Icon';
import { useDocumentSearchModel } from '#client/app/workspace/useDocumentSearchModel';
import { useDocumentSearchShortcut } from '#client/app/workspace/useDocumentSearchShortcut';
import Editor from '#client/editor/shell/Editor';
import { KeyboardReference } from '#client/editor/shell/KeyboardReference';
import { EditorViewProvider, useEditorViewActions, useOpenDocument, useZoomPath } from '#client/editor/view/EditorViewProvider';
import { APP_TITLE, formatNavigationLabel } from '#client/ui/navigation-label';
import { workspaceRoom } from '#platform/net/workspace-room';
import { DocumentMenu } from '../document/DocumentMenu';
import { DocumentSearchInput, DocumentSearchResults } from '../document/DocumentSearch';
import DocumentToolbar from '../document/DocumentToolbar';
import { useDocumentDialogs } from '../document/useDocumentDialogs';
import { noteMenuTargetHandlers } from '../document/note-menu-target';
import { useFocusEditorInput } from '../document/useFocusEditorInput';
import { readDocument } from './notes-api';
import type { WorkspaceEntry } from './use-workspaces';

/** A workspace's document in the editor, joined to the workspace's room, whose hub saves it to the file. */
export function WorkspaceDocumentView({
  workspace,
  workspaces,
  zoomNoteId,
  zoomRequestId,
  onZoomNoteIdChange,
  onClose,
  onDeleted,
  onOpenWorkspace,
  onOpenRef,
}: {
  workspace: WorkspaceEntry;
  /** The account's workspaces, which search lists by name. */
  workspaces: readonly WorkspaceEntry[];
  zoomNoteId: string | null;
  zoomRequestId?: number;
  onZoomNoteIdChange: (noteId: string | null, zoomRequestId: number) => void;
  onClose: () => void;
  onDeleted: () => void;
  onOpenWorkspace: (workspace: WorkspaceEntry) => void;
  /** Opens a note of another workspace, or the workspace, by its note reference. */
  onOpenRef: (ref: string) => void;
}) {
  return (
    <EditorViewProvider docId={workspace.getId()} onZoomNoteIdChange={onZoomNoteIdChange} zoomNoteId={zoomNoteId} zoomRequestId={zoomRequestId}>
      <WorkspaceDocument
        onClose={onClose}
        onDeleted={onDeleted}
        onOpenRef={onOpenRef}
        onOpenWorkspace={onOpenWorkspace}
        workspace={workspace}
        workspaces={workspaces}
        zoomed={zoomNoteId !== null}
      />
    </EditorViewProvider>
  );
}

function WorkspaceDocument({ workspace, workspaces, zoomed, onClose, onDeleted, onOpenRef, onOpenWorkspace }: {
  workspace: WorkspaceEntry;
  workspaces: readonly WorkspaceEntry[];
  zoomed: boolean;
  onClose: () => void;
  onDeleted: () => void;
  onOpenWorkspace: (workspace: WorkspaceEntry) => void;
  onOpenRef: (ref: string) => void;
}) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const shareTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [menuTarget, setMenuTarget] = useState<'header' | 'note'>('header');
  const [statusHost, setStatusHost] = useState<HTMLDivElement | null>(null);
  const [editingToolbarHost, setEditingToolbarHost] = useState<HTMLDivElement | null>(null);
  const [sourceHost, setSourceHost] = useState<HTMLDivElement | null>(null);
  const [sourceOpen, setSourceOpen] = useState(false);
  const { requestZoomNoteId } = useEditorViewActions();
  const { userId } = useUserDataRuntime();
  const zoomPath = useZoomPath();
  const openDocument = useOpenDocument();
  const { documentDialog, openDelete, openRename, openShare } = useDocumentDialogs(headingRef, onDeleted);
  const id = workspace.getId();
  const readReadme = async (signal: AbortSignal) => {
    const readme = await readDocument(`${id}/README.md`, { depth: 0, content: true }, signal);
    // Text that isn't UTF-8 has no spelling to keep.
    return readme.contentEncoding === 'base64' ? '' : readme.content ?? '';
  };
  const sourceShown = sourceOpen && !zoomed;
  const name = workspace.getText();
  const sharing = workspace.getSharing();
  const shareLabels = {
    private: 'Share workspace — Private · Only you have access',
    'shared-by-you': `Share workspace — Shared by you · ${workspace.getMembers().length + 1} people have access`,
    'shared-with-you': 'View workspace access — Shared with you · You can edit',
  };
  const label = formatNavigationLabel(name);
  const titleItem = zoomPath.at(-1) ?? null;
  const pageTitle = titleItem
    ? `${formatNavigationLabel(titleItem.label)} · ${label} · ${APP_TITLE}`
    : `${label} · ${APP_TITLE}`;

  const focusEditorInput = useFocusEditorInput(shellRef);
  const otherWorkspaces = useMemo(() => workspaces.filter((entry) => entry.getId() !== id), [id, workspaces]);
  const search = useDocumentSearchModel({
    focusEditorInput,
    setZoomNoteId: requestZoomNoteId,
    workspaces: {
      entries: otherWorkspaces,
      current: id,
      label: formatNavigationLabel(name, Number.POSITIVE_INFINITY),
      open: onOpenWorkspace,
      openRef: onOpenRef,
    },
  });
  useDocumentSearchShortcut(search.focusSearch);
  let activeMenuTarget = menuTarget;
  if (zoomed) activeMenuTarget = 'note';
  else if (search.searchModeActive) activeMenuTarget = 'header';
  let paneLayout: string | undefined;
  if (search.searchModeActive) paneLayout = 'document-editor-pane--hidden';
  else if (sourceShown) paneLayout = 'workspace-document-split';

  const targetHeader = () => {
    if (!shellRef.current?.querySelector('[data-note-menu]')) setMenuTarget('header');
  };

  useEffect(() => {
    document.title = pageTitle;
    return () => { document.title = APP_TITLE; };
  }, [pageTitle]);

  return (
    <div className="document-editor-shell" data-menu-target={activeMenuTarget} ref={shellRef}>
      <DocumentToolbar
        documentLabel={label}
        keyboardReference={<KeyboardReference commandKFinds onClose={focusEditorInput} />}
        onSelectHome={onClose}
        onSelectNoteId={requestZoomNoteId}
        onStatusHostChange={setStatusHost}
        path={zoomPath}
        searchControl={<DocumentSearchInput model={search} />}
        shareControl={sharing && (
          <TooltipTrigger>
            <Button
              aria-label={shareLabels[sharing]}
              className="document-share-button"
              data-shared={sharing !== 'private'}
              onPress={() => openShare(workspace, shareTriggerRef.current)}
              ref={shareTriggerRef}
            >
              <Icon fill={sharing === 'private' ? 'none' : 'currentColor'} icon={IconShare} size={20} />
            </Button>
            <Tooltip className="remdo-tooltip document-share-tooltip" placement="bottom">
              {shareLabels[sharing]}
            </Tooltip>
          </TooltipTrigger>
        )}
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
          <div
            className="location-header-toolbar"
            ref={setEditingToolbarHost}
            style={{ visibility: search.searchModeActive ? 'hidden' : undefined }}
          />
          <ActionTooltip label="Markdown source">
            <ToggleButton
              aria-label="Markdown source"
              className="workspace-source-toggle"
              isSelected={sourceOpen}
              onChange={setSourceOpen}
              style={{ visibility: search.searchModeActive ? 'hidden' : undefined }}
            >
              <IconMarkdown aria-hidden="true" size={18} />
            </ToggleButton>
          </ActionTooltip>
        </div>
      )}
      <DocumentSearchResults model={search} />
      <div className={paneLayout}>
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
