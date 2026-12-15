import { Container } from '@mantine/core';
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { Navigate, useLoaderData, useLocation, useNavigate } from 'react-router-dom';
import type { ParsedDocumentRef } from '#document-routes';
import { useNoteRouteNavigation, useOpenNoteRef, useZoomRequestId } from './note-route-navigation';
import { useDocumentSearchShortcut } from './useDocumentSearchShortcut';
import { useAccountNotebook } from './notebooks/use-notebooks';
import { NotebookDocumentView } from './notebooks/NotebookDocumentView';
import { NotebooksError } from './notebooks/NotebooksError';
import { LinkNotebookRoute } from './LinkNotebookRoute';
import { NOTEBOOK_UNAVAILABLE_STATE } from './notebooks/notebook-unavailable';

/** Opens the notebook for the account, falling back to its link or the unavailable notice on Home. */
export default function NoteRoute({ linkKey = null }: { linkKey?: string | null }) {
  const { docId, noteId } = useLoaderData<ParsedDocumentRef>();
  const { notebooks, notebook, gone } = useAccountNotebook(docId);
  const zoomRequestId = useZoomRequestId();
  const { navigateHome, navigateHomeToSearch, navigateToZoomNote } = useNoteRouteNavigation(docId);
  const navigate = useNavigate();
  const openNoteRef = useOpenNoteRef();
  const location = useLocation();
  const [deletedAt, setDeletedAt] = useState<string | null>(null);
  // A list refresh can temporarily clear gone. Keep a resolved link view mounted during the reread.
  const [unlisted, setUnlisted] = useState(false);
  const [deniedAt, setDeniedAt] = useState<number | null>(null);
  const leaving = deletedAt === location.key;
  const missing = gone && !leaving;
  if (missing && !unlisted) setUnlisted(true);
  const viaLink = linkKey !== null && !notebook && unlisted;
  // The link view answers a refusal, so sharing the notebook again later starts afresh.
  if (viaLink && deniedAt !== null) setDeniedAt(null);
  // A refused connection alone doesn't show the account lost the notebook; only a list read
  // settled since can. A cancelled read settles nothing.
  const denied = deniedAt !== null && notebooks.readAt > deniedAt && !notebooks.refreshing && !leaving;
  useDocumentSearchShortcut(notebook || viaLink ? null : navigateHomeToSearch);
  const { refresh } = notebooks;

  useEffect(() => {
    if (deniedAt !== null) void refresh();
  }, [deniedAt, refresh]);

  if (viaLink) return <LinkNotebookRoute key={`${docId}#${linkKey}`} linkKey={linkKey} />;
  if (missing || denied) return <Navigate replace state={NOTEBOOK_UNAVAILABLE_STATE} to="/" />;
  if (!notebook) {
    return notebooks.listUnavailable && !notebooks.listed
      ? <Container className="document-route-container" component="main" fluid><NotebooksError onRetry={notebooks.retry} problem={notebooks.problem ?? 'load'} /></Container>
      : null;
  }
  return (
    <Container className="document-route-container" component="main" fluid>
      <NotebookDocumentView
        key={docId}
        listNotice={notebooks.problem && <NotebooksError onRetry={notebooks.retry} problem={notebooks.problem} />}
        onAccessDenied={() => { setDeniedAt((current) => current ?? Date.now()); }}
        onClose={navigateHome}
        onDeleted={() => {
          // eslint-disable-next-line react/dom-no-flush-sync -- The list's refresh renders on a later task and must find the deletion recorded.
          flushSync(() => setDeletedAt(location.key));
          // Its entry leaves history, so Back doesn't return to a notebook that's gone.
          void navigate('/', { replace: true });
        }}
        onOpenRef={openNoteRef}
        onZoomNoteIdChange={navigateToZoomNote}
        notebook={notebook}
        notebooks={notebooks.notebooks}
        zoomNoteId={noteId}
        zoomRequestId={zoomRequestId}
        zoomRouteKey={location.key}
      />
    </Container>
  );
}
