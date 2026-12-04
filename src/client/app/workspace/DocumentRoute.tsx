import { Container } from '@mantine/core';
import { useLoaderData } from 'react-router-dom';
import { EditorViewProvider } from '#client/editor/view/EditorViewProvider';
import type { ParsedDocumentRef } from '#document-routes';
import DocumentWorkspace from './document/DocumentWorkspace';
import { useNoteRouteNavigation, useZoomRequestId } from './note-route-navigation';
import { useDocumentSearchShortcut } from './useDocumentSearchShortcut';

export default function DocumentRoute() {
  const zoomRequestId = useZoomRequestId();
  const parsedRef = useLoaderData<ParsedDocumentRef>();
  const docId = parsedRef.docId;
  const zoomNoteId = parsedRef.noteId;
  const { navigateHome, navigateHomeToSearch, navigateToZoomNote } = useNoteRouteNavigation(docId);
  useDocumentSearchShortcut(navigateHomeToSearch);

  return (
    <Container className="document-route-container" component="main" fluid>
      <EditorViewProvider
        docId={docId}
        onZoomNoteIdChange={navigateToZoomNote}
        zoomNoteId={zoomNoteId}
        zoomRequestId={zoomRequestId}
      >
        <DocumentWorkspace
          docId={docId}
          zoomNoteId={zoomNoteId}
          onSelectHome={navigateHome}
        />
      </EditorViewProvider>
    </Container>
  );
}
