import { Button, Container } from '@mantine/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLoaderData } from 'react-router-dom';
import Editor from '#client/editor/shell/Editor';
import { EditorViewProvider, useEditorViewActions, useZoomPath } from '#client/editor/view/EditorViewProvider';
import { formatNavigationLabel } from '#client/ui/navigation-label';
import type { ParsedDocumentRef } from '#document-routes';
import { api, requireData } from '#platform/http/api-client';
import type { components } from '#platform/http/api-schema';
import { LINK_KEY_HEADER, notebookRoom } from '#platform/net/notebook-room';
import { DocumentSearchInput, DocumentSearchResults } from './document/DocumentSearch';
import DocumentToolbar from './document/DocumentToolbar';
import { useFocusEditorInput } from './document/useFocusEditorInput';
import { useNotebookPageTitle } from './document/useNotebookPageTitle';
import { useNoteRouteNavigation, useZoomRequestId } from './note-route-navigation';
import { NotebooksError } from './notebooks/NotebooksError';
import { useDocumentSearchModel } from './useDocumentSearchModel';
import { useDocumentSearchShortcut } from './useDocumentSearchShortcut';

type LinkedNotebook = components['schemas']['LinkedNotebook'];

const NO_OTHER_NOTEBOOKS = [] as const;
const ignore = () => {};

/** The notebook the link opens, or null when it opens none. */
async function readLinkedNotebook(id: string, key: string, signal: AbortSignal): Promise<LinkedNotebook | null> {
  const result = await api.GET('/api/linked-notebooks/{notebook_id}', {
    params: { path: { notebook_id: id }, header: { [LINK_KEY_HEADER]: key } },
    signal,
  });
  return result.response.status === 404 ? null : requireData(result);
}

/**
 * A notebook its link opens read-only, to a visitor it isn't shared with. Nothing of it stays on the
 * device, and its account's notebooks, if any, are left as they are. A signed-out visitor, offered
 * `signInPath`, has no Home.
 */
export function LinkNotebookRoute({ linkKey, signInPath }: { linkKey: string; signInPath?: string }) {
  const { docId, noteId } = useLoaderData<ParsedDocumentRef>();
  const [attempt, setAttempt] = useState(0);
  // Back and Forward between two links keep this route mounted, so an answer counts only for its own request.
  const request = `${docId}#${linkKey}#${attempt}`;
  // A signed-out visitor has no query client, which only the account's runtime provides.
  const [answer, setAnswer] = useState<{ request: string; data?: LinkedNotebook | null; failed?: true } | null>(null);
  const linked = answer?.request === request ? answer : { request };
  useEffect(() => {
    const controller = new AbortController();
    readLinkedNotebook(docId, linkKey, controller.signal).then(
      (data) => setAnswer({ request, data }),
      () => { if (!controller.signal.aborted) setAnswer({ request, failed: true }); },
    );
    return () => controller.abort();
  }, [docId, linkKey, request]);
  const zoomRequestId = useZoomRequestId();
  const { navigateToZoomNote } = useNoteRouteNavigation(docId);
  const refuse = useCallback(() => setAnswer({ request, data: null }), [request]);

  let content = null;
  if (linked.data === null) content = <DeadLink signInPath={signInPath} />;
  else if (linked.failed) {
    content = <NotebooksError onRetry={() => { setAttempt((count) => count + 1); }} />;
  }
  else if (linked.data) {
    content = (
      <EditorViewProvider docId={docId} onZoomNoteIdChange={navigateToZoomNote} zoomNoteId={noteId} zoomRequestId={zoomRequestId}>
        <LinkNotebookDocument
          linkKey={linkKey}
          notebook={linked.data}
          onRefused={refuse}
          signInPath={signInPath}
          zoomed={noteId !== null}
        />
      </EditorViewProvider>
    );
  }
  return <Container className="document-route-container" component="main" fluid>{content}</Container>;
}

function LinkNotebookDocument({ notebook, linkKey, zoomed, onRefused, signInPath }: {
  notebook: LinkedNotebook;
  linkKey: string;
  zoomed: boolean;
  onRefused: () => void;
  signInPath?: string;
}) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const { requestZoomNoteId } = useEditorViewActions();
  const zoomPath = useZoomPath();
  const focusEditorInput = useFocusEditorInput(shellRef);
  const { id, name, sharedBy } = notebook;
  const { navigateHome } = useNoteRouteNavigation(id);
  const onHome = signInPath === undefined ? navigateHome : undefined;
  const headingName = formatNavigationLabel(name, Number.POSITIVE_INFINITY);
  const label = formatNavigationLabel(name);
  const search = useDocumentSearchModel({
    focusEditorInput,
    setZoomNoteId: requestZoomNoteId,
    notebooks: { entries: NO_OTHER_NOTEBOOKS, current: id, label: headingName, openRef: ignore },
  });
  useDocumentSearchShortcut(search.focusSearch);
  useNotebookPageTitle(label, zoomPath);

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
