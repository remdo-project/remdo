import { useEffect, useMemo, useRef, useState } from 'react';
import { useUserDataRuntime } from '#client/app/user-data/user-data';
import { IconMarkdown, IconShare } from '@tabler/icons-react';
import { Button, ToggleButton, Tooltip, TooltipTrigger } from 'react-aria-components';
import { ActionTooltip } from '#client/ui/ActionTooltip';
import { Icon } from '#client/ui/Icon';
import { useDocumentSearchModel } from '#client/app/notebook/useDocumentSearchModel';
import { useDocumentSearchShortcut } from '#client/app/notebook/useDocumentSearchShortcut';
import Editor from '#client/editor/shell/Editor';
import { KeyboardReference } from '#client/editor/shell/KeyboardReference';
import { EditorViewProvider, useEditorViewActions, useEditorSession, useZoomPath } from '#client/editor/view/EditorViewProvider';
import { APP_TITLE, formatNavigationLabel } from '#client/ui/navigation-label';
import { notebookRoom } from '#platform/net/notebook-room';
import { DocumentMenu } from '../document/DocumentMenu';
import { DocumentSearchInput, DocumentSearchResults } from '../document/DocumentSearch';
import DocumentToolbar from '../document/DocumentToolbar';
import { useDocumentDialogs } from '../document/useDocumentDialogs';
import { noteMenuTargetHandlers } from '../document/note-menu-target';
import { useFocusEditorInput } from '../document/useFocusEditorInput';
import { readDocument } from './notes-api';
import type { NotebookEntry } from './use-notebooks';

/** A notebook's document in the editor, joined to the notebook's room, whose hub saves it to the file. */
export function NotebookDocumentView({
  notebook,
  notebooks,
  zoomNoteId,
  zoomRequestId,
  onZoomNoteIdChange,
  onClose,
  onDeleted,
  onOpenRef,
}: {
  notebook: NotebookEntry;
  /** The account's notebooks, which search lists by name. */
  notebooks: readonly NotebookEntry[];
  zoomNoteId: string | null;
  zoomRequestId?: number;
  onZoomNoteIdChange: (noteId: string | null, zoomRequestId: number) => void;
  onClose: () => void;
  onDeleted: () => void;
  onOpenRef: (ref: string) => void;
}) {
  return (
    <EditorViewProvider docId={notebook.getId()} onZoomNoteIdChange={onZoomNoteIdChange} zoomNoteId={zoomNoteId} zoomRequestId={zoomRequestId}>
      <NotebookDocument
        onClose={onClose}
        onDeleted={onDeleted}
        onOpenRef={onOpenRef}
        notebook={notebook}
        notebooks={notebooks}
        zoomed={zoomNoteId !== null}
      />
    </EditorViewProvider>
  );
}

function NotebookDocument({ notebook, notebooks, zoomed, onClose, onDeleted, onOpenRef }: {
  notebook: NotebookEntry;
  notebooks: readonly NotebookEntry[];
  zoomed: boolean;
  onClose: () => void;
  onDeleted: () => void;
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
  const editorSession = useEditorSession();
  const { documentDialog, openDelete, openRename, openShare } = useDocumentDialogs(headingRef, onDeleted);
  const id = notebook.getId();
  const readReadme = async (signal: AbortSignal) => {
    const readme = await readDocument(`${id}/README.md`, { depth: 0, content: true }, signal);
    // Text that isn't UTF-8 has no spelling to keep.
    return readme.contentEncoding === 'base64' ? '' : readme.content ?? '';
  };
  const sourceShown = sourceOpen && !zoomed;
  const name = notebook.getText();
  const sharing = notebook.getSharing();
  const shareLabels = {
    private: 'Share notebook — Private · Only you have access',
    'shared-by-you': `Share notebook — Shared by you · ${notebook.getMembers().length + 1} people have access`,
    'shared-with-you': 'View notebook access — Shared with you · You can edit',
  };
  const label = formatNavigationLabel(name);
  const titleItem = zoomPath.at(-1) ?? null;
  const pageTitle = titleItem
    ? `${formatNavigationLabel(titleItem.label)} · ${label} · ${APP_TITLE}`
    : `${label} · ${APP_TITLE}`;

  const focusEditorInput = useFocusEditorInput(shellRef);
  const otherNotebooks = useMemo(() => notebooks.filter((entry) => entry.getId() !== id), [id, notebooks]);
  const search = useDocumentSearchModel({
    focusEditorInput,
    setZoomNoteId: requestZoomNoteId,
    notebooks: {
      entries: otherNotebooks,
      current: id,
      label: formatNavigationLabel(name, Number.POSITIVE_INFINITY),
      openRef: onOpenRef,
    },
  });
  useDocumentSearchShortcut(search.focusSearch);
  let activeMenuTarget = menuTarget;
  if (zoomed) activeMenuTarget = 'note';
  else if (search.searchModeActive) activeMenuTarget = 'header';
  let paneLayout: string | undefined;
  if (search.searchModeActive) paneLayout = 'document-editor-pane--hidden';
  else if (sourceShown) paneLayout = 'notebook-document-split';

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
        keyboardReference={<KeyboardReference onClose={focusEditorInput} />}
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
              onPress={() => openShare(notebook, shareTriggerRef.current)}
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
              note={notebook}
              onDelete={openDelete}
              onRename={openRename}
              onShare={openShare}
              view={editorSession?.view}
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
              className="notebook-source-toggle"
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
            room={notebookRoom(id)}
            accountId={userId}
            onSelectHome={onClose}
            statusPortalRoot={statusHost}
            editingToolbarPortalRoot={editingToolbarHost}
            markdownSource={sourceShown ? { loadSource: readReadme, portalRoot: sourceHost } : null}
          />
        </div>
        {sourceShown && <div className="notebook-document-source" ref={setSourceHost} />}
      </div>
      {documentDialog}
    </div>
  );
}
