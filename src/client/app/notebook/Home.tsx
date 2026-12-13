import { Container } from '@mantine/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { createDocumentPath } from '#document-routes';
import { Notice } from '#client/ui/Notice';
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
  const mainRef = useRef<HTMLDivElement>(null);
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

  const listNotice = notebooks.problem && <NotebooksError onRetry={notebooks.retry} problem={notebooks.problem} />;
  return (
    <Container ref={mainRef} className="document-route-container" component="main" fluid>
      {notebooks.problem === 'load' && listNotice}
      {notebookUnavailable && (
        <Notice title="This notebook is no longer available." tone="warning" role="alert" onDismiss={() => {
          setDismissedUnavailableKey(location.key);
          mainRef.current?.querySelector('h1')?.focus();
        }}>You’re back on Home.</Notice>
      )}
      {notebooks.problem !== 'load' && listNotice}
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
