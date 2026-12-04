import { Container } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import { useLoaderData, useLocation, useNavigate } from 'react-router-dom';
import { createDocumentPath } from '#document-routes';
import type { ParsedDocumentRef } from '#document-routes';
import DocumentRoute from './DocumentRoute';
import { useNoteRouteNavigation, useOpenNoteRef, useZoomRequestId } from './note-route-navigation';
import { useDocumentSearchShortcut } from './useDocumentSearchShortcut';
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
  const { navigateHome, navigateHomeToSearch, navigateToZoomNote } = useNoteRouteNavigation(docId);
  const navigate = useNavigate();
  const openNoteRef = useOpenNoteRef();
  const location = useLocation();
  // Decided once per URL, so a list that changes later doesn't swap the editor out.
  const [choice, setChoice] = useState<{ docId: string; workspace: boolean } | null>(null);
  const knowable = workspaces.listed || workspaces.listUnavailable
    || sessionState.status === 'offline-remembered';
  if (knowable && choice?.docId !== docId) setChoice({ docId, workspace: workspace !== undefined });
  const isWorkspace = choice?.docId === docId ? choice.workspace : null;
  // Once the URL is decided, the workspace's view or the editor document's route takes it.
  useDocumentSearchShortcut(isWorkspace === null ? navigateHomeToSearch : null);
  // Delete refreshes the list before the view closes, which isn't the workspace leaving. The key
  // is kept first because the list's observers hear of the refresh only on a later task, and
  // stops matching once another navigation supersedes the close.
  const deletedAtKeyRef = useRef<string | null>(null);
  const gone = isWorkspace === true && !workspace && workspaces.listed;

  useEffect(() => {
    if (gone && deletedAtKeyRef.current !== location.key) {
      void navigate('/', { replace: true, state: WORKSPACE_UNAVAILABLE_STATE });
    }
  }, [gone, location.key, navigate]);

  if (isWorkspace === false) return <DocumentRoute />;
  if (!workspace) return null;
  return (
    <Container className="document-route-container" component="main" fluid>
      {workspaces.error && <WorkspacesError onRetry={workspaces.retry} />}
      <WorkspaceDocumentView
        key={docId}
        onClose={navigateHome}
        onDeleted={() => {
          deletedAtKeyRef.current = location.key;
          // Its entry leaves history, so Back doesn't return to a workspace that's gone.
          void navigate('/', { replace: true });
        }}
        onOpenRef={openNoteRef}
        onOpenWorkspace={(entry) => { void navigate(createDocumentPath(entry.getId())); }}
        onZoomNoteIdChange={navigateToZoomNote}
        workspace={workspace}
        workspaces={workspaces.workspaces}
        zoomNoteId={noteId}
        zoomRequestId={zoomRequestId}
      />
    </Container>
  );
}
