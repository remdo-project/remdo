import type { ReactNode } from 'react';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useUserDataRuntime } from '#client/app/user-data/user-data';
import { IconMarkdown, IconShare } from '@tabler/icons-react';
import { Button, ToggleButton, Tooltip, TooltipTrigger } from 'react-aria-components';
import { ActionTooltip } from '#client/ui/ActionTooltip';
import { Icon } from '#client/ui/Icon';
import { useDocumentSearchModel } from '#client/app/notebook/useDocumentSearchModel';
import { useDocumentSearchShortcut } from '#client/app/notebook/useDocumentSearchShortcut';
import Editor from '#client/editor/shell/Editor';
import type { EnterOutline } from '#client/editor/view/app-surface';
import { KeyboardReference } from '#client/editor/shell/KeyboardReference';
import { EditorViewProvider, useEditorViewActions, useEditorSession, useZoomPath } from '#client/editor/view/EditorViewProvider';
import { formatNavigationLabel } from '#client/ui/navigation-label';
import { notebookRoom } from '#platform/net/notebook-room';
import { DocumentMenu } from '../document/DocumentMenu';
import { DocumentSearchInput, DocumentSearchResults } from '../document/DocumentSearch';
import DocumentToolbar from '../document/DocumentToolbar';
import { useDocumentDialogs } from '../document/useDocumentDialogs';
import { useNotebookPageTitle } from '../document/useNotebookPageTitle';
import { noteMenuTargetHandlers } from '../document/note-menu-target';
import { useFocusEditorInput } from '../document/useFocusEditorInput';
import { NotebookNameField } from './NotebookNameField';
import { accountNotes, serverNotes } from './notes-api';
import type { NotebookEntry } from './use-notebooks';

function titleCaret(button: HTMLButtonElement, x: number, y: number, name: string) {
  const caret = button.ownerDocument.caretPositionFromPoint(x, y);
  const rect = button.getBoundingClientRect();
  const outsideOffset = x < rect.left || y < rect.top ? 0 : name.length;
  const offset = caret?.offsetNode.nodeType === Node.TEXT_NODE && button.contains(caret.offsetNode) ? caret.offset : outsideOffset;
  // A single-line input drops line breaks from stored names.
  return name.slice(0, offset).replaceAll(/[\r\n]/gu, '').length;
}

/** A notebook's document in the editor, joined to the notebook's room, whose hub saves it to the file. */
export function NotebookDocumentView({
  notebook,
  listNotice,
  notebooks,
  zoomNoteId,
  zoomRequestId,
  zoomRouteKey,
  onZoomNoteIdChange,
  onAccessDenied,
  onClose,
  onDeleted,
  onOpenRef,
}: {
  notebook: NotebookEntry;
  listNotice?: ReactNode;
  /** The account's notebooks, which search lists by name. */
  notebooks: readonly NotebookEntry[];
  zoomNoteId: string | null;
  zoomRequestId?: number;
  zoomRouteKey?: string;
  onZoomNoteIdChange: (noteId: string | null, zoomRequestId: number, history?: 'push') => void;
  onAccessDenied: () => void;
  onClose: () => void;
  onDeleted: () => void;
  onOpenRef: (ref: string) => void;
}) {
  return (
    <EditorViewProvider docId={notebook.getId()} onZoomNoteIdChange={onZoomNoteIdChange} zoomNoteId={zoomNoteId} zoomRequestId={zoomRequestId} zoomRouteKey={zoomRouteKey}>
      <NotebookDocument
        onAccessDenied={onAccessDenied}
        onClose={onClose}
        onDeleted={onDeleted}
        onOpenRef={onOpenRef}
        listNotice={listNotice}
        notebook={notebook}
        notebooks={notebooks}
        zoomed={zoomNoteId !== null}
      />
    </EditorViewProvider>
  );
}

function NotebookDocument({ notebook, listNotice, notebooks, zoomed, onAccessDenied, onClose, onDeleted, onOpenRef }: {
  notebook: NotebookEntry;
  listNotice?: ReactNode;
  notebooks: readonly NotebookEntry[];
  zoomed: boolean;
  onAccessDenied: () => void;
  onClose: () => void;
  onDeleted: () => void;
  onOpenRef: (ref: string) => void;
}) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const [renameOpening, setRenameOpening] = useState<{ name: string; selection?: [number, number] } | null>(null);
  const renameTriggerRef = useRef<HTMLButtonElement | null>(null);
  const titleButtonRef = useRef<HTMLButtonElement | null>(null);
  const pointerAnchorRef = useRef(0);
  const enterOutlineRef = useRef<EnterOutline>(null);
  const shareTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [menuTarget, setMenuTarget] = useState<'header' | 'note'>('header');
  const [noticeHost, setNoticeHost] = useState<HTMLDivElement | null>(null);
  const [statusHost, setStatusHost] = useState<HTMLDivElement | null>(null);
  const [editingToolbarHost, setEditingToolbarHost] = useState<HTMLDivElement | null>(null);
  const [sourceHost, setSourceHost] = useState<HTMLDivElement | null>(null);
  const [sourceOpen, setSourceOpen] = useState(false);
  const { requestZoomNoteId } = useEditorViewActions();
  const { userId } = useUserDataRuntime();
  const zoomPath = useZoomPath();
  const editorSession = useEditorSession();
  const { documentDialog, openClone, openDelete, openShare } = useDocumentDialogs(headingRef, () => {
    renameTriggerRef.current = null;
    // eslint-disable-next-line react/dom-no-flush-sync -- An open name field's blocker would otherwise cancel leaving the deleted notebook.
    flushSync(() => setRenameOpening(null));
    onDeleted();
  });
  const id = notebook.getId();
  const readReadme = async (signal: AbortSignal) => {
    const readme = await accountNotes.read(`${id}/README.md`, { depth: 0, content: true, signal });
    // Text that isn't UTF-8 has no spelling to keep.
    return readme.kind !== 'document' || readme.contentEncoding === 'base64' ? '' : readme.content ?? '';
  };
  const sourceShown = sourceOpen && !zoomed;
  const name = notebook.getText();
  const headingName = formatNavigationLabel(name, Number.POSITIVE_INFINITY);
  const focusTitle = useCallback(() => {
    renameTriggerRef.current = titleButtonRef.current;
    // An already open field keeps its draft, which can be longer than the saved name.
    setRenameOpening({ name, selection: [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY] });
  }, [name]);
  const closeRename = (restoreFocus: boolean) => {
    if (!restoreFocus) renameTriggerRef.current = null;
    setRenameOpening(null);
  };
  useLayoutEffect(() => {
    const trigger = renameTriggerRef.current;
    if (renameOpening || !trigger) return;
    renameTriggerRef.current = null;
    (trigger.isConnected ? trigger : headingRef.current)?.focus({ preventScroll: true });
  }, [renameOpening]);
  const sharing = notebook.getSharing();
  const shareLabels = {
    private: 'Share notebook — Private · Only you have access',
    'shared-by-you': [
      'Share notebook — Shared by you',
      ...(notebook.getMembers().length > 0 ? [`${notebook.getMembers().length + 1} people have access`] : []),
      ...(notebook.getLink()?.role === 'view' ? ['Anyone with the link can view'] : []),
    ].join(' · '),
    'shared-with-you': `View notebook access — Shared with you · You can ${notebook.getRole() === 'view' ? 'view' : 'edit'}`,
  };
  const label = formatNavigationLabel(name);
  useNotebookPageTitle(label, zoomPath);

  const focusEditorInput = useFocusEditorInput(shellRef);
  const otherNotebooks = useMemo(() => notebooks.filter((entry) => entry.getId() !== id), [id, notebooks]);
  const search = useDocumentSearchModel({
    focusEditorInput,
    setZoomNoteId: requestZoomNoteId,
    notebooks: {
      entries: otherNotebooks,
      current: id,
      label: headingName,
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

  const editableTitleAndOutline = !zoomed && !search.searchModeActive && notebook.canRename() && notebook.canEdit();
  const targetHeader = () => {
    if (!shellRef.current?.querySelector('[data-note-menu]')) setMenuTarget('header');
  };

  return (
    <div className="document-editor-shell" data-menu-target={activeMenuTarget} ref={shellRef}>
      <div ref={setNoticeHost} />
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
              onClone={openClone}
              onDelete={openDelete}
              onShare={openShare}
              view={editorSession?.view}
            />
            <h1 aria-label={headingName} className="location-header-title" ref={headingRef} tabIndex={-1}>
              {notebook.canRename() ? (
                <button
                  aria-label={`Rename notebook: ${headingName}`}
                  hidden={Boolean(renameOpening)}
                  ref={titleButtonRef}
                  onPointerDown={(event) => {
                    pointerAnchorRef.current = titleCaret(event.currentTarget, event.clientX, event.clientY, name);
                    if (event.pointerType === 'mouse') event.currentTarget.setPointerCapture(event.pointerId);
                  }}
                  onClick={(event) => {
                    renameTriggerRef.current = event.currentTarget;
                    const end = titleCaret(event.currentTarget, event.clientX, event.clientY, name);
                    setRenameOpening({ name, selection: event.detail === 0 ? undefined : [pointerAnchorRef.current, end] });
                  }}
                  type="button"
                >
                  {/* CSS collapses these spaces visually while DOM caret offsets still index the stored name. */}
                  <span>{name.trim() ? name.replaceAll(/\s/gu, ' ') : headingName}</span>
                </button>
              ) : headingName}
            </h1>
            {renameOpening && (
              <NotebookNameField
                onClose={closeRename}
                enterOutline={editorSession && editableTitleAndOutline ? action => enterOutlineRef.current?.(action) : undefined}
                openingSelection={renameOpening.selection}
                openingName={renameOpening.name}
                rename={notebook.rename}
              />
            )}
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
            onAccessDenied={onAccessDenied}
            onSelectHome={onClose}
            notices={{ host: noticeHost, additional: listNotice }}
            statusPortalRoot={statusHost}
            editingToolbarPortalRoot={editingToolbarHost}
            markdownSource={sourceShown ? { loadSource: readReadme, portalRoot: sourceHost } : null}
            documentTitle={editableTitleAndOutline
              ? { enterOutlineRef, focusTitle } : undefined}
            readOnly={!notebook.canEdit()}
            notesServer={serverNotes}
          />
        </div>
        {sourceShown && <div className="notebook-document-source" ref={setSourceHost} />}
      </div>
      {documentDialog}
    </div>
  );
}
