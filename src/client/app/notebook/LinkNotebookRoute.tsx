import { Button, Container } from '@mantine/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLoaderData } from 'react-router-dom';
import Editor from '#client/editor/shell/Editor';
import { EditorViewProvider, useEditorViewActions, useZoomPath } from '#client/editor/view/EditorViewProvider';
import { APP_TITLE, formatNavigationLabel } from '#client/ui/navigation-label';
import type { ParsedDocumentRef } from '#document-routes';
import { api } from '#platform/http/api-client';
import type { components } from '#platform/http/api-schema';
import { LINK_KEY_HEADER, notebookRoom } from '#platform/net/notebook-room';
import { DocumentSearchInput, DocumentSearchResults } from './document/DocumentSearch';
import DocumentToolbar from './document/DocumentToolbar';
import { useFocusEditorInput } from './document/useFocusEditorInput';
import { useNoteRouteNavigation, useZoomRequestId } from './note-route-navigation';
import { NotebooksError } from './notebooks/NotebooksError';
import { useDocumentSearchModel } from './useDocumentSearchModel';
import { useDocumentSearchShortcut } from './useDocumentSearchShortcut';

type LinkedNotebook = components['schemas']['LinkedNotebook'];

const NO_OTHER_NOTEBOOKS = [] as const;
const ignore = () => {};

/** The notebook the link opens, or null when it opens none. */
async function readLinkedNotebook(id: string, key: string, signal: AbortSignal): Promise<LinkedNotebook | null> {
  const { data, response } = await api.GET('/api/linked-notebooks/{notebook_id}', {
    params: { path: { notebook_id: id }, header: { [LINK_KEY_HEADER]: key } },
    signal,
  });
  if (response.status === 404) return null;
  if (!data) throw new Error(`Opening the link failed: ${response.status}`);
  return data;
}

/**
 * A notebook its link opens read-only, to a visitor it isn't shared with. Nothing of it stays on the
 * device, and its account's notebooks, if any, are left as they are. A signed-out visitor, offered
 * `signInPath`, has no Home.
 */
export function LinkNotebookRoute({ linkKey, signInPath }: { linkKey: string; signInPath?: string }) {
  const { docId, noteId } = useLoaderData<ParsedDocumentRef>();
  const [refused, setRefused] = useState(false);
  // A signed-out visitor has no query client, which only the account's runtime provides.
  const [linked, setLinked] = useState<{ data?: LinkedNotebook | null; failed?: true }>({});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    readLinkedNotebook(docId, linkKey, controller.signal).then(
      (data) => setLinked({ data }),
      () => { if (!controller.signal.aborted) setLinked({ failed: true }); },
    );
    return () => controller.abort();
  }, [attempt, docId, linkKey]);
  const zoomRequestId = useZoomRequestId();
  const { navigateHome, navigateToZoomNote } = useNoteRouteNavigation(docId);
  const refuse = useCallback(() => setRefused(true), []);

  let content = null;
  if (refused || linked.data === null) content = <DeadLink signInPath={signInPath} />;
  else if (linked.failed) {
    content = <NotebooksError onRetry={() => { setLinked({}); setAttempt((count) => count + 1); }} />;
  }
  else if (linked.data) {
    content = (
      <EditorViewProvider docId={docId} onZoomNoteIdChange={navigateToZoomNote} zoomNoteId={noteId} zoomRequestId={zoomRequestId}>
        <LinkNotebookDocument
          linkKey={linkKey}
          notebook={linked.data}
          onHome={signInPath === undefined ? navigateHome : undefined}
          onRefused={refuse}
          signInPath={signInPath}
          zoomed={noteId !== null}
        />
      </EditorViewProvider>
    );
  }
  return <Container className="document-route-container" component="main" fluid>{content}</Container>;
}

function LinkNotebookDocument({ notebook, linkKey, zoomed, onHome, onRefused, signInPath }: {
  notebook: LinkedNotebook;
  linkKey: string;
  zoomed: boolean;
  onHome?: () => void;
  onRefused: () => void;
  signInPath?: string;
}) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const { requestZoomNoteId } = useEditorViewActions();
  const zoomPath = useZoomPath();
  const focusEditorInput = useFocusEditorInput(shellRef);
  const { id, name, sharedBy } = notebook;
  const headingName = formatNavigationLabel(name, Number.POSITIVE_INFINITY);
  const label = formatNavigationLabel(name);
  const search = useDocumentSearchModel({
    focusEditorInput,
    setZoomNoteId: requestZoomNoteId,
    notebooks: { entries: NO_OTHER_NOTEBOOKS, current: id, label: headingName, openRef: ignore },
  });
  useDocumentSearchShortcut(search.focusSearch);
  const titleItem = zoomPath.at(-1) ?? null;
  const pageTitle = titleItem
    ? `${formatNavigationLabel(titleItem.label)} · ${label} · ${APP_TITLE}`
    : `${label} · ${APP_TITLE}`;

  useEffect(() => {
    document.title = pageTitle;
    return () => { document.title = APP_TITLE; };
  }, [pageTitle]);

  return (
    <div className="document-editor-shell" data-menu-target="note" ref={shellRef}>
      <DocumentToolbar
        documentLabel={label}
        onSelectHome={onHome}
        onSelectNoteId={requestZoomNoteId}
        onStatusHostChange={ignore}
        path={zoomPath}
        searchControl={<DocumentSearchInput model={search} />}
      />
      <p className="link-view-banner">
        {signInPath === undefined
          ? 'You\'re viewing with a link. It isn\'t added to your notebooks.'
          : (
              <>
                You&apos;re viewing with a link, read-only.
                <a href={signInPath}>Sign in</a>
              </>
            )}
      </p>
      {!zoomed && (
        <div className="location-header">
          <div className="location-header-heading link-view-heading">
            <h1 aria-label={headingName} className="location-header-title">{headingName}</h1>
            {sharedBy && <p className="link-view-owner">Shared by {sharedBy}</p>}
          </div>
        </div>
      )}
      <DocumentSearchResults model={search} />
      <div className={search.searchModeActive ? 'document-editor-pane--hidden' : undefined}>
        <div className="document-editor-pane">
          <Editor
            accountId={undefined}
            docId={id}
            editingToolbar={false}
            key={id}
            linkKey={linkKey}
            onAccessDenied={onRefused}
            onSelectHome={onHome ?? ignore}
            readOnly
            room={notebookRoom(id)}
            statusPortalRoot={null}
          />
        </div>
      </div>
    </div>
  );
}

function DeadLink({ signInPath }: { signInPath?: string }) {
  return (
    <section className="link-view-dead">
      <h1>This link doesn&apos;t open a notebook</h1>
      <p>It may have been reset or turned off, or the notebook may have been deleted. Ask its owner for a new link.</p>
      {signInPath === undefined
        ? <Button component={Link} to="/" variant="default">Go to Home</Button>
        : <Button color="violet" component="a" href={signInPath}>Sign in</Button>}
    </section>
  );
}
