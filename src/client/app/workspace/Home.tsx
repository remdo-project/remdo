import { Alert, Container } from '@mantine/core';
import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { createDocumentPath } from '#document-routes';
import { APP_TITLE } from '#client/ui/navigation-label';
import { HomeView } from './document/HomeView';
import { DocumentCreateDialog } from './document/DocumentCreateDialog';
import { useOpenNoteRef } from './note-route-navigation';
import { isFocusDocumentSearchState } from './useDocumentSearchShortcut';
import { useWorkspaces } from './workspaces/use-workspaces';
import { WorkspacesError } from './workspaces/WorkspacesError';
import { isWorkspaceUnavailableState } from './workspaces/workspace-unavailable';
import './DocumentRoute.css';

export default function Home() {
  const workspaces = useWorkspaces();
  const [createWorkspaceOpen, setCreateWorkspaceOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  // History traversal is a new navigation intent: Back to this entry must not
  // report the workspace again or pull focus into the field.
  const navigationType = useNavigationType();
  const [dismissedUnavailableKey, setDismissedUnavailableKey] = useState<string | null>(null);
  const workspaceUnavailable = navigationType !== 'POP' && isWorkspaceUnavailableState(location.state)
    && location.key !== dismissedUnavailableKey;
  const focusSearchRequested = navigationType === 'PUSH' && isFocusDocumentSearchState(location.state);
  const openDocument = useCallback((docId: string) => {
    void navigate(createDocumentPath(docId));
  }, [navigate]);
  const openNoteRef = useOpenNoteRef();

  useEffect(() => {
    document.title = `Home · ${APP_TITLE}`;
    return () => { document.title = APP_TITLE; };
  }, []);

  return (
    <Container className="document-route-container" component="main" fluid>
      {workspaces.error && <WorkspacesError onRetry={workspaces.retry} />}
      {workspaceUnavailable && (
        <Alert closeButtonLabel="Dismiss" color="red" onClose={() => setDismissedUnavailableKey(location.key)} title="This workspace is no longer available." withCloseButton />
      )}
      <HomeView
        focusSearchRequested={focusSearchRequested}
        workspaces={workspaces.workspaces}
        onCreateWorkspace={() => setCreateWorkspaceOpen(true)}
        onSelectWorkspace={(workspace) => openDocument(workspace.getId())}
        onOpenNoteRef={openNoteRef}
      />
      {createWorkspaceOpen && (
        <DocumentCreateDialog
          existingNames={workspaces.workspaces.map((workspace) => workspace.getText())}
          kind="workspace"
          onClose={() => setCreateWorkspaceOpen(false)}
          onCreate={async (name) => { openDocument(await workspaces.create(name)); }}
        />
      )}
    </Container>
  );
}
