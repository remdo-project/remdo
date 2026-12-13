import { useCallback, useState } from 'react';
import Editor from '#client/editor/shell/Editor';
import { EditorViewProvider } from '#client/editor/view/EditorViewProvider';
import type { EditorViewBindings } from '#client/editor/view/EditorViewProvider';

export function TestEditorView({
  docId,
  room,
  viewProps = {},
}: {
  docId: string;
  room: string;
  viewProps?: EditorViewBindings;
}) {
  const controlledZoomNoteId = viewProps.zoomNoteId;
  const [requestedZoom, setRequestedZoom] = useState<{ noteId: string | null; requestId?: number }>({ noteId: null });
  const controlled = controlledZoomNoteId !== undefined;
  const handleZoomNoteIdChange = useCallback((noteId: string | null, requestId: number) => {
    if (!controlled) {
      setRequestedZoom({ noteId, requestId });
    }
  }, [controlled]);

  return (
    <EditorViewProvider
      docId={docId}
      onZoomNoteIdChange={handleZoomNoteIdChange}
      zoomNoteId={controlled ? controlledZoomNoteId : requestedZoom.noteId}
      zoomRequestId={controlled ? undefined : requestedZoom.requestId}
    >
      <Editor docId={docId} room={room} accountId={undefined} onAccessDenied={() => {}} onSelectHome={() => {}} statusPortalRoot={null} />
    </EditorViewProvider>
  );
}
