import { Container } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import { useLoaderData, useLocation, useNavigate } from 'react-router-dom';
import type { ParsedDocumentRef } from '#document-routes';
import DocumentRoute from './DocumentRoute';
import { useNoteRouteNavigation, useZoomRequestId } from './note-route-navigation';
import { useWorkspaces } from './workspaces/use-workspaces';
import { WorkspaceDocumentView } from './workspaces/WorkspaceDocumentView';
import { WorkspacesError } from './workspaces/WorkspacesError';
import { WORKSPACE_UNAVAILABLE_STATE } from './workspaces/workspace-unavailable';

/**
 * Opens `/n/<id>` as the account's workspace with that ID, otherwise as an editor document. A
 * migrated editor document shares its workspace's ID, so the workspace wins.
 */
export default function NoteRoute() {
  const { docId, noteId, sessionState } = useLoaderData<ParsedDocumentRef & { sessionState: { status: string } }>();
  const workspaces = useWorkspaces();
  const workspace = workspaces.workspaces.find((entry) => entry.getId() === docId);
  const zoomRequestId = useZoomRequestId();
  const { navigateHome, navigateToZoomNote } = useNoteRouteNavigation(docId);
  const navigate = useNavigate();
  const location = useLocation();
  const [openedId, setOpenedId] = useState<string | null>(null);
  if (workspace && openedId !== docId) setOpenedId(docId);
  // Delete refreshes the list before the view closes, which isn't the workspace leaving. The key
  // is kept first because the list's observers hear of the refresh only on a later task, and
  // stops matching once another navigation supersedes the close.
  const deletedAtKeyRef = useRef<string | null>(null);
  const gone = openedId === docId && !workspace && workspaces.listed;

  useEffect(() => {
    if (gone && deletedAtKeyRef.current !== location.key) {
      void navigate('/', { replace: true, state: WORKSPACE_UNAVAILABLE_STATE });
    }
  }, [gone, location.key, navigate]);

  if (!workspace) {
    if (gone) return null;
    // Offline, the list may never load; workspaces don't open offline yet.
    if (workspaces.listed || sessionState.status === 'offline-remembered') return <DocumentRoute />;
    if (!workspaces.error) return null;
  }
  return (
    <Container className="document-route-container" component="main" fluid>
      {workspaces.error && <WorkspacesError onRetry={workspaces.retry} />}
      {workspace && (
        <WorkspaceDocumentView
          key={docId}
          onClose={navigateHome}
          onDeleted={() => {
            deletedAtKeyRef.current = location.key;
            // Its entry leaves history, so Back doesn't return to a workspace that's gone.
            void navigate('/', { replace: true });
          }}
          onZoomNoteIdChange={navigateToZoomNote}
          workspace={workspace}
          zoomNoteId={noteId}
          zoomRequestId={zoomRequestId}
        />
      )}
    </Container>
  );
}
