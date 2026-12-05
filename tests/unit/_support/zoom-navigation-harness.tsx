import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { createDocumentPath, parseDocumentRef } from '#document-routes';
import { getTestBridgeRegistry } from '#client/editor/dev/testBridgeRegistry';
import { readFixtureMarkdown } from '#tools/fixtures';
import { $startTestDocument } from '#tests-common/test-document';
import { config } from '#config';
import { serveWorkspaces, TestMantineProvider } from '#tests';
import Home from '#client/app/workspace/Home';
import NoteRoute from '#client/app/workspace/NoteRoute';
import { createTestWorkspace } from '../collab/_support/workspaces';

// Keep the real router, workspace, and editor together: these races cross all
// three boundaries. Only route completion is held, without relying on timers.
export async function renderZoomNavigation(initialNoteId: string | null = 'note1') {
  const docId = await createTestWorkspace();
  if (!config.env.COLLAB_ENABLED) serveWorkspaces([{ id: docId, text: 'Navigation', sharedBy: null, members: [] }]);
  let pendingRoute: { noteId: string | null; promise: Promise<void> } | undefined;
  const loader = async (noteId: string | null) => {
    if (pendingRoute?.noteId === noteId) {
      await pendingRoute.promise;
    }
    return { docId, noteId };
  };
  const router = createMemoryRouter([
    {
      path: '/',
      element: <Home />,
    },
    {
      path: '/n/:docRef',
      element: <NoteRoute />,
      hydrateFallbackElement: <div />,
      loader: ({ params }) => loader(parseDocumentRef(params.docRef)!.noteId),
    },
  ], { initialEntries: [createDocumentPath(docId)] });
  const nextEditor = getTestBridgeRegistry().waitForNext();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TestMantineProvider><RouterProvider router={router} /></TestMantineProvider>
    </QueryClientProvider>,
  );
  const api = await nextEditor;
  await api._bridge.waitForCollaborationReady();
  await act(async () => {
    const source = await readFixtureMarkdown('tree-complex');
    await api.mutate(() => $startTestDocument(source));
    if (initialNoteId !== null) {
      await router.navigate(createDocumentPath(docId, initialNoteId));
    }
  });
  return {
    api,
    docId,
    router,
    holdRoute(noteId: string | null) {
      let release!: () => void;
      const promise = new Promise<void>((resolve) => { release = resolve; });
      pendingRoute = { noteId, promise };
      return release;
    },
  };
}
