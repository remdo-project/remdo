import { act, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notebookRoom } from '#platform/net/notebook-room';
import { createSeparateTestNotebook } from '#tests-collab/notebooks';
import { EditorViewProvider, useEditorSession } from '#client/editor/view/EditorViewProvider';
import Editor from './Editor';
import { TestMantineProvider } from '#tests';

const hydration = vi.hoisted(() => ({ ready: false, docId: '' }));

vi.mock('#client/editor/runtime/collaboration/CollaborationProvider', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#client/editor/runtime/collaboration/CollaborationProvider')>();
  return {
    ...actual,
    useCollaborationStatus: () => {
      const status = actual.useCollaborationStatus();
      return status.docId === hydration.docId
        ? { ...status, hydrated: hydration.ready && status.hydrated }
        : status;
    },
  };
});

vi.mock('./DevEditorSeam', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./DevEditorSeam')>();
  return {
    // Match production for this editor without disabling the harness's bridge.
    DevEditorSeam: (props: Parameters<typeof actual.DevEditorSeam>[0]) => props.editorSession.documentId === hydration.docId
      ? null
      : <actual.DevEditorSeam {...props} />,
  };
});

/** Requests data immediately when the real host lends its editorSession. */
function ImmediateSearchConsumer() {
  const editorSession = useEditorSession();
  const [result, setResult] = useState('unavailable');
  useEffect(() => {
    if (!editorSession) {
      return;
    }
    void editorSession.search({ query: '', limit: 10, childPreviewLimit: 2 }).then(
      ({ flatResults }) => setResult(String(flatResults.length)),
      () => setResult('failed'),
    );
  }, [editorSession]);
  return <output data-testid="editor-session-search-result">{result}</output>;
}

function EditorWithConsumer() {
  return (
    <TestMantineProvider>
      <EditorViewProvider docId={hydration.docId} onZoomNoteIdChange={() => {}}>
        <ImmediateSearchConsumer />
        <Editor docId={hydration.docId} room={notebookRoom(hydration.docId)} accountId={undefined} onAccessDenied={() => {}} statusPortalRoot={null} onSelectHome={() => {}} />
      </EditorViewProvider>
    </TestMantineProvider>
  );
}

beforeEach(async () => {
  hydration.docId = await createSeparateTestNotebook();
});

afterEach(() => {
  hydration.ready = false;
});

describe('editor session readiness', () => {
  it('lends a committed searchable document after hydration', async () => {
    const view = render(<EditorWithConsumer />);
    expect(screen.getByTestId('editor-session-search-result')).toHaveTextContent('unavailable');

    act(() => {
      hydration.ready = true;
      view.rerender(<EditorWithConsumer />);
    });

    await waitFor(() => {
      expect(screen.getByTestId('editor-session-search-result')).toHaveTextContent('1');
    });
  });
});
