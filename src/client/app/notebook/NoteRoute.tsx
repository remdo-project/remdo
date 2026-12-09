import { Container } from '@mantine/core';
import { useEffect, useRef } from 'react';
import { useLoaderData, useLocation, useNavigate } from 'react-router-dom';
import type { ParsedDocumentRef } from '#document-routes';
import { useNoteRouteNavigation, useOpenNoteRef, useZoomRequestId } from './note-route-navigation';
import { useDocumentSearchShortcut } from './useDocumentSearchShortcut';
import { useNotebooks } from './notebooks/use-notebooks';
import { NotebookDocumentView } from './notebooks/NotebookDocumentView';
import { NotebooksError } from './notebooks/NotebooksError';
import { NOTEBOOK_UNAVAILABLE_STATE } from './notebooks/notebook-unavailable';
import { LinkNotebookRoute } from './LinkNotebookRoute';

/**
 * Opens `/n/<id>` as the account's notebook with that ID, or through `linkKey` when the account
 * has none; any other ID reports it unavailable on Home.
 */
export default function NoteRoute({ linkKey = null }: { linkKey?: string | null }) {
  const { docId, noteId } = useLoaderData<ParsedDocumentRef>();
  const notebooks = useNotebooks();
  const notebook = notebooks.notebooks.find((entry) => entry.getId() === docId);
  const viaLink = linkKey !== null && notebooks.listed && !notebook;
  const zoomRequestId = useZoomRequestId();
  const { navigateHome, navigateHomeToSearch, navigateToZoomNote } = useNoteRouteNavigation(docId);
  const navigate = useNavigate();
  const openNoteRef = useOpenNoteRef();
  const location = useLocation();
  useDocumentSearchShortcut(notebook || viaLink ? null : navigateHomeToSearch);
  // Delete refreshes the list before the view closes, which isn't the notebook leaving. The key
  // is kept first because the list's observers hear of the refresh only on a later task, and
  // stops matching once another navigation supersedes the close.
  const deletedAtKeyRef = useRef<string | null>(null);
  // A cached list may predate the notebook, so only the read since opening decides it's gone.
  const gone = notebooks.listed && !notebooks.refreshing && !notebook && !viaLink;

  useEffect(() => {
    if (gone && deletedAtKeyRef.current !== location.key) {
      void navigate('/', { replace: true, state: NOTEBOOK_UNAVAILABLE_STATE });
    }
  }, [gone, location.key, navigate]);

  if (viaLink) return <LinkNotebookRoute linkKey={linkKey} />;
  if (!notebook) {
    return notebooks.listUnavailable && !notebooks.listed
      ? <Container className="document-route-container" component="main" fluid><NotebooksError onRetry={notebooks.retry} /></Container>
      : null;
  }
  return (
    <Container className="document-route-container" component="main" fluid>
      {notebooks.error && <NotebooksError onRetry={notebooks.retry} />}
      <NotebookDocumentView
        key={docId}
        onClose={navigateHome}
        onDeleted={() => {
          deletedAtKeyRef.current = location.key;
          // Its entry leaves history, so Back doesn't return to a notebook that's gone.
          void navigate('/', { replace: true });
        }}
        onOpenRef={openNoteRef}
        onZoomNoteIdChange={navigateToZoomNote}
        notebook={notebook}
        notebooks={notebooks.notebooks}
        zoomNoteId={noteId}
        zoomRequestId={zoomRequestId}
      />
    </Container>
  );
}
