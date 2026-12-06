import { Alert, Container } from '@mantine/core';
import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { createDocumentPath } from '#document-routes';
import { APP_TITLE } from '#client/ui/navigation-label';
import { HomeView } from './document/HomeView';
import { DocumentCreateDialog } from './document/DocumentCreateDialog';
import { useOpenNoteRef } from './note-route-navigation';
import { isFocusDocumentSearchState } from './useDocumentSearchShortcut';
import { useNotebooks } from './notebooks/use-notebooks';
import { NotebooksError } from './notebooks/NotebooksError';
import { isNotebookUnavailableState } from './notebooks/notebook-unavailable';
import './DocumentRoute.css';

export default function Home() {
  const notebooks = useNotebooks();
  const [createNotebookOpen, setCreateNotebookOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  // History traversal is a new navigation intent: Back to this entry must not
  // report the notebook again or pull focus into the field.
  const navigationType = useNavigationType();
  const [dismissedUnavailableKey, setDismissedUnavailableKey] = useState<string | null>(null);
  const notebookUnavailable = navigationType !== 'POP' && isNotebookUnavailableState(location.state)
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
      {notebooks.error && <NotebooksError onRetry={notebooks.retry} />}
      {notebookUnavailable && (
        <Alert closeButtonLabel="Dismiss" color="red" onClose={() => setDismissedUnavailableKey(location.key)} title="This notebook is no longer available." withCloseButton />
      )}
      <HomeView
        focusSearchRequested={focusSearchRequested}
        notebooks={notebooks.notebooks}
        onCreateNotebook={() => setCreateNotebookOpen(true)}
        onSelectNotebook={(notebook) => openDocument(notebook.getId())}
        onOpenNoteRef={openNoteRef}
      />
      {createNotebookOpen && (
        <DocumentCreateDialog
          existingNames={notebooks.notebooks.map((notebook) => notebook.getText())}
          onClose={() => setCreateNotebookOpen(false)}
          onCreate={async (name) => { openDocument(await notebooks.create(name)); }}
        />
      )}
    </Container>
  );
}
