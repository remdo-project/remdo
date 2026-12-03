import { Container } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import { useLoaderData, useNavigate } from 'react-router-dom';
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
  const [openedId, setOpenedId] = useState<string | null>(null);
  if (workspace && openedId !== docId) setOpenedId(docId);
  // Delete refreshes the list before the view closes, which isn't the workspace leaving.
  const closingRef = useRef(false);
  const gone = openedId === docId && !workspace && !workspaces.loading && !workspaces.error;

  useEffect(() => {
    if (gone && !closingRef.current) void navigate('/', { replace: true, state: WORKSPACE_UNAVAILABLE_STATE });
  }, [gone, navigate]);

  if (workspace) {
    return (
      <Container className="document-route-container" component="main" fluid>
        {workspaces.error && <WorkspacesError onRetry={workspaces.retry} />}
        <WorkspaceDocumentView
          onClose={() => {
            closingRef.current = true;
            navigateHome();
          }}
          onZoomNoteIdChange={navigateToZoomNote}
          workspace={workspace}
          zoomNoteId={noteId}
          zoomRequestId={zoomRequestId}
        />
      </Container>
    );
  }
  // Offline, the list may never load; workspaces don't open offline yet.
  if (gone || (sessionState.status !== 'offline-remembered' && workspaces.loading)) return null;
  if (sessionState.status !== 'offline-remembered' && workspaces.error) {
    return (
      <Container className="document-route-container" component="main" fluid>
        <WorkspacesError onRetry={workspaces.retry} />
      </Container>
    );
  }
  return <DocumentRoute />;
}
