import { onlineManager, QueryClient } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom';
import { NOTES_QUERY_KEY } from '#client/app/user-data/stored-user-data';
import { parseDocumentRef } from '#document-routes';
import { serveWorkspaces, TestAccountProvider, TestMantineProvider } from '#tests';
import NoteRoute from './NoteRoute';
import { FOCUS_DOCUMENT_SEARCH_STATE } from './useDocumentSearchShortcut';

// The views behind the route join live rooms, which this test of the choice between them doesn't run.
vi.mock('./workspaces/WorkspaceDocumentView', () => ({
  WorkspaceDocumentView: ({ workspace, zoomNoteId, onZoomNoteIdChange, onClose, onDeleted }: {
    workspace: { getId: () => string };
    zoomNoteId: string | null;
    onZoomNoteIdChange: (noteId: string | null, zoomRequestId: number) => void;
    onClose: () => void;
    onDeleted: () => void;
  }) => (
    <>
      <p>{`workspace ${workspace.getId()} zoomed to ${zoomNoteId}`}</p>
      <button onClick={() => onZoomNoteIdChange('note1', 1)} type="button">Zoom</button>
      <button onClick={onClose} type="button">Close</button>
      <button onClick={onDeleted} type="button">Deleted</button>
    </>
  ),
}));
vi.mock('./DocumentRoute', () => ({ default: () => <p>editor document</p> }));

let client: QueryClient;
let unmountRoute: () => void;

function Home() {
  const location = useLocation();
  return <p>{`Home ${JSON.stringify(location.state)}`}</p>;
}

function renderRoute(path: string) {
  const router = createMemoryRouter([
    // Like the app's, Home's loader keeps the route open while it runs.
    { path: '/', loader: () => new Promise((resolve) => { setTimeout(resolve, 50, null); }), element: <Home /> },
    {
      path: 'n/:docRef',
      loader: ({ params }) => parseDocumentRef(params.docRef),
      element: <NoteRoute />,
      hydrateFallbackElement: <div />,
    },
  ], { initialEntries: [path] });
  ({ unmount: unmountRoute } = render(
    <TestAccountProvider client={client}>
      <TestMantineProvider>
        <RouterProvider router={router} />
      </TestMantineProvider>
    </TestAccountProvider>,
  ));
  return router;
}

function newClient() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

beforeEach(newClient);

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('opens a listed workspace, zoomed to the note its URL names, over an editor document with its ID', async () => {
  serveWorkspaces([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  const router = renderRoute('/n/trip_note3');

  expect(await screen.findByText('workspace trip zoomed to note3')).toBeInTheDocument();
  expect(screen.queryByText('editor document')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Zoom' }));
  expect(await screen.findByText('workspace trip zoomed to note1')).toBeInTheDocument();
  expect(router.state.location.pathname).toBe('/n/trip_note1');
  expect(router.state.historyAction).toBe('REPLACE');
});

it('goes to Home search on Cmd/Ctrl+K before the workspace list loads', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => await new Promise<Response>(() => {})));
  const router = renderRoute('/n/trip');
  await waitFor(() => expect(router.state.initialized).toBe(true));
  await act(() => new Promise((resolve) => { setTimeout(resolve, 0); }));

  fireEvent.keyDown(document.body, { key: 'k', metaKey: true });

  await waitFor(() => expect(router.state.location.state).toEqual(FOCUS_DOCUMENT_SEARCH_STATE));
});

it('opens an ID the account lists no workspace for as an editor document', async () => {
  serveWorkspaces([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  renderRoute('/n/other');

  expect(await screen.findByText('editor document')).toBeInTheDocument();
});

it('keeps an open editor document when a later read of the list fails', async () => {
  serveWorkspaces([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  renderRoute('/n/other');
  const shown = await screen.findByText('editor document');

  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 500 })));
  await act(() => client.invalidateQueries({ queryKey: NOTES_QUERY_KEY }));
  await waitFor(() => expect(client.getQueryState([...NOTES_QUERY_KEY, 'me'])?.status).toBe('error'));
  await act(() => new Promise((resolve) => { setTimeout(resolve, 0); }));

  expect(screen.getByText('editor document')).toBe(shown);
});

it('opens an editor document when the workspace list doesn\'t load', async () => {
  serveWorkspaces([]);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 500 })));
  renderRoute('/n/other');

  expect(await screen.findByText('editor document')).toBeInTheDocument();
});

function goOffline() {
  localStorage.setItem('remdo-authenticated-session', '1');
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
  onlineManager.setOnline(false);
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
  onTestFinished(() => {
    onlineManager.setOnline(true);
    Reflect.deleteProperty(navigator, 'onLine');
  });
}

async function readListThenReopen(workspaces: Parameters<typeof serveWorkspaces>[0]) {
  localStorage.setItem('remdo-authenticated-session', '1');
  serveWorkspaces(workspaces);
  renderRoute('/n/trip');
  await waitFor(() => expect(localStorage.getItem('remdo-workspace-list')).not.toBeNull());
  unmountRoute();
  newClient();
}

it('opens a workspace offline from the list last read', async () => {
  await readListThenReopen([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  goOffline();
  renderRoute('/n/trip');

  expect(await screen.findByText('workspace trip zoomed to null')).toBeInTheDocument();
});

it('opens an editor document offline when no list was read', async () => {
  goOffline();
  renderRoute('/n/trip');

  expect(await screen.findByText('editor document')).toBeInTheDocument();
});

it('opens an editor document offline when another account read the list', async () => {
  await readListThenReopen([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  localStorage.setItem('remdo-workspace-list', localStorage.getItem('remdo-workspace-list')!.replace('"alice"', '"bob"'));
  goOffline();
  renderRoute('/n/trip');

  expect(await screen.findByText('editor document')).toBeInTheDocument();
});

it('opens an editor document when the server refuses the list, whatever was read before', async () => {
  await readListThenReopen([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 401 })));
  renderRoute('/n/trip');

  expect(await screen.findByText('editor document')).toBeInTheDocument();
});

it('opens a workspace created since the list was last read', async () => {
  await readListThenReopen([]);
  serveWorkspaces([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  renderRoute('/n/trip');

  expect(await screen.findByText('workspace trip zoomed to null')).toBeInTheDocument();
});

it('opens a listed workspace when only its sharing fails to load', async () => {
  serveWorkspaces([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  const serve = globalThis.fetch;
  let listRead: () => void = () => {};
  const listReady = new Promise<void>((resolve) => { listRead = resolve; });
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/workspaces') return new Response(null, { status: 500 });
    if (pathname === '/api/notes/me') await listReady;
    return serve(request);
  }));
  renderRoute('/n/trip');
  await waitFor(() => expect(client.getQueryState([...NOTES_QUERY_KEY, 'sharing'])?.status).toBe('error'));
  await act(() => new Promise((resolve) => { setTimeout(resolve, 0); }));

  listRead();

  expect(await screen.findByText('workspace trip zoomed to null')).toBeInTheDocument();
  expect(screen.queryByText('editor document')).toBeNull();
});

it('keeps an open editor document when the list later lists its ID', async () => {
  const { server } = serveWorkspaces([]);
  renderRoute('/n/trip');
  const shown = await screen.findByText('editor document');

  server.workspaces = [{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }];
  await act(() => client.invalidateQueries({ queryKey: NOTES_QUERY_KEY }));
  await act(() => new Promise((resolve) => { setTimeout(resolve, 0); }));

  expect(screen.getByText('editor document')).toBe(shown);
  expect(screen.queryByText(/^workspace trip/u)).toBeNull();
});

it('returns Home with a notice when the open workspace leaves the list', async () => {
  const { server } = serveWorkspaces([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  renderRoute('/n/trip');
  await screen.findByText('workspace trip zoomed to null');

  server.workspaces = [];
  await act(() => client.invalidateQueries({ queryKey: NOTES_QUERY_KEY }));

  expect(await screen.findByText('Home {"workspaceUnavailable":true}')).toBeInTheDocument();
});

it('returns Home without a notice, in place of its entry, after the view deletes its workspace', async () => {
  const { server } = serveWorkspaces([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  const router = renderRoute('/n/trip');
  const deleted = await screen.findByRole('button', { name: 'Deleted' });

  server.workspaces = [];
  await act(async () => {
    await client.refetchQueries({ queryKey: NOTES_QUERY_KEY });
    fireEvent.click(deleted);
  });

  expect(await screen.findByText('Home null')).toBeInTheDocument();
  expect(router.state.historyAction).toBe('REPLACE');
});

it('still reports the workspace leaving after another navigation supersedes deleting it', async () => {
  const { server } = serveWorkspaces([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  const router = renderRoute('/n/trip');
  fireEvent.click(await screen.findByRole('button', { name: 'Deleted' }));
  await act(() => router.navigate('/n/trip_note1'));
  await screen.findByText('workspace trip zoomed to note1');

  server.workspaces = [];
  await act(() => client.invalidateQueries({ queryKey: NOTES_QUERY_KEY }));

  expect(await screen.findByText('Home {"workspaceUnavailable":true}')).toBeInTheDocument();
});
