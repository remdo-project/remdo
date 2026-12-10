import { Container } from '@mantine/core';
import { useState } from 'react';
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
  const [refusal, setRefusal] = useState<'unlisted' | 'access' | null>(null);
  const leaving = deletedAt === location.key;
  const missing = gone && !leaving;
  const denied = refusal === 'access' && !leaving;
  if (missing && refusal !== 'unlisted') setRefusal('unlisted');
  const viaLink = linkKey !== null && (denied || (!notebook && refusal === 'unlisted'));
  useDocumentSearchShortcut(notebook || viaLink ? null : navigateHomeToSearch);

  if (viaLink) return <LinkNotebookRoute key={`${docId}#${linkKey}`} linkKey={linkKey} />;
  if (denied || missing) return <Navigate replace state={NOTEBOOK_UNAVAILABLE_STATE} to="/" />;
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
        onAccessDenied={() => setRefusal('access')}
        onClose={navigateHome}
        onDeleted={() => {
          setDeletedAt(location.key);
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
