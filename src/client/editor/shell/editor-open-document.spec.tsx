import { act, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '#config';
import { workspaceRoom } from '#platform/net/workspace-room';
import { createSeparateTestWorkspace } from '#tests-collab/workspaces';
import { EditorViewProvider, useOpenDocument } from '#client/editor/view/EditorViewProvider';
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
    DevEditorSeam: (props: Parameters<typeof actual.DevEditorSeam>[0]) => props.openDocument.documentId === hydration.docId
      ? null
      : <actual.DevEditorSeam {...props} />,
  };
});

/** Requests data immediately when the real host lends its openDocument. */
function ImmediateSearchConsumer() {
  const openDocument = useOpenDocument();
  const [result, setResult] = useState('unavailable');
  useEffect(() => {
    if (!openDocument) {
      return;
    }
    void openDocument.search({ query: '', limit: 10, childPreviewLimit: 2 }).then(
      ({ flatResults }) => setResult(String(flatResults.length)),
      () => setResult('failed'),
    );
  }, [openDocument]);
  return <output data-testid="open-document-search-result">{result}</output>;
}

function EditorWithConsumer() {
  return (
    <TestMantineProvider>
      <EditorViewProvider docId={hydration.docId} onZoomNoteIdChange={() => {}}>
        <ImmediateSearchConsumer />
        <Editor docId={hydration.docId} room={config.env.COLLAB_ENABLED ? workspaceRoom(hydration.docId) : undefined} accountId={undefined} statusPortalRoot={null} onSelectHome={() => {}} />
      </EditorViewProvider>
    </TestMantineProvider>
  );
}

beforeEach(async () => {
  hydration.docId = await createSeparateTestWorkspace();
});

afterEach(() => {
  hydration.ready = false;
});

describe('editor open document readiness', () => {
  it('lends a committed searchable document after hydration', async () => {
    const view = render(<EditorWithConsumer />);
    expect(screen.getByTestId('open-document-search-result')).toHaveTextContent('unavailable');

    act(() => {
      hydration.ready = true;
      view.rerender(<EditorWithConsumer />);
    });

    await waitFor(() => {
      expect(screen.getByTestId('open-document-search-result')).toHaveTextContent('1');
    });
  });
});
