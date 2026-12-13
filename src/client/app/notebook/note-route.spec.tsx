import { onlineManager, QueryClient } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom';
import { NOTES_QUERY_KEY } from '#client/app/user-data/stored-user-data';
import { parseDocumentRef } from '#document-routes';
import { serveNotebooks, TestAccountProvider, TestMantineProvider } from '#tests';
import NoteRoute from './NoteRoute';
import { FOCUS_DOCUMENT_SEARCH_STATE } from './useDocumentSearchShortcut';

// The views behind the route join live rooms, which this test of the choice between them doesn't run.
vi.mock('./notebooks/NotebookDocumentView', () => ({
  NotebookDocumentView: ({ notebook, zoomNoteId, onZoomNoteIdChange, onClose, onDeleted, onAccessDenied }: {
    notebook: { getId: () => string };
    zoomNoteId: string | null;
    onZoomNoteIdChange: (noteId: string | null, zoomRequestId: number) => void;
    onClose: () => void;
    onDeleted: () => void;
    onAccessDenied: () => void;
  }) => (
    <>
      <p>{`notebook ${notebook.getId()} zoomed to ${zoomNoteId}`}</p>
      <button onClick={() => onZoomNoteIdChange('note1', 1)} type="button">Zoom</button>
      <button onClick={onClose} type="button">Close</button>
      <button onClick={onAccessDenied} type="button">Refuse document connection</button>
      <button onClick={onDeleted} type="button">Deleted</button>
    </>
  ),
}));

vi.mock('./LinkNotebookRoute', () => ({
  LinkNotebookRoute: ({ linkKey }: { linkKey: string }) => <p>{`Viewing with ${linkKey}`}</p>,
}));

let client: QueryClient;
let unmountRoute: () => void;

function Home() {
  const location = useLocation();
  return <p>{`Home ${JSON.stringify(location.state)}`}</p>;
}

function renderRoute(path: string, linkKey: string | null = null) {
  const router = createMemoryRouter([
    // Like the app's, Home's loader keeps the route open while it runs.
    { path: '/', loader: () => new Promise((resolve) => { setTimeout(resolve, 50, null); }), element: <Home /> },
    {
      path: 'n/:docRef',
      loader: ({ params }) => parseDocumentRef(params.docRef),
      element: <NoteRoute linkKey={linkKey} />,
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

it('opens a listed notebook, zoomed to the note its URL names', async () => {
  serveNotebooks([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  const router = renderRoute('/n/trip_note3');

  expect(await screen.findByText('notebook trip zoomed to note3')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Zoom' }));
  expect(await screen.findByText('notebook trip zoomed to note1')).toBeInTheDocument();
  expect(router.state.location.pathname).toBe('/n/trip_note1');
  expect(router.state.historyAction).toBe('REPLACE');
});

it('goes to Home search on Cmd/Ctrl+K before the notebook list loads', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => await new Promise<Response>(() => {})));
  const router = renderRoute('/n/trip');
  await waitFor(() => expect(router.state.initialized).toBe(true));
  await act(() => new Promise((resolve) => { setTimeout(resolve, 0); }));

  fireEvent.keyDown(document.body, { key: 'k', metaKey: true });

  await waitFor(() => expect(router.state.location.state).toEqual(FOCUS_DOCUMENT_SEARCH_STATE));
});

it('returns Home with a notice for an ID the account lists no notebook for', async () => {
  serveNotebooks([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  renderRoute('/n/other');

  expect(await screen.findByText('Home {"notebookUnavailable":true}')).toBeInTheDocument();
});

it('replaces a still-listed notebook with the Home notice when collaboration refuses access', async () => {
  serveNotebooks([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  const router = renderRoute('/n/trip');
  fireEvent.click(await screen.findByRole('button', { name: 'Refuse document connection' }));

  expect(await screen.findByText('Home {"notebookUnavailable":true}')).toBeInTheDocument();
  expect(router.state.historyAction).toBe('REPLACE');
});

it('opens a notebook through its link once the list read after a refused connection drops it', async () => {
  const { server } = serveNotebooks([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  renderRoute('/n/trip', 'linkKey');
  const refuse = await screen.findByRole('button', { name: 'Refuse document connection' });
  server.notebooks = [];
  fireEvent.click(refuse);

  expect(await screen.findByText('Viewing with linkKey')).toBeInTheDocument();
});

it('returns Home with a notice, not the link, when the list read after a refused connection still lists the notebook', async () => {
  serveNotebooks([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  renderRoute('/n/trip', 'linkKey');
  fireEvent.click(await screen.findByRole('button', { name: 'Refuse document connection' }));

  expect(await screen.findByText('Home {"notebookUnavailable":true}')).toBeInTheDocument();
});

it('waits out a list read cancelled by a newer one before deciding a refused connection', async () => {
  const { server, fetch } = serveNotebooks([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  const router = renderRoute('/n/trip', 'linkKey');
  const refuse = await screen.findByRole('button', { name: 'Refuse document connection' });
  const served = fetch.getMockImplementation()!;
  let held = false;
  fetch.mockImplementationOnce(async () => { held = true; return await new Promise<Response>(() => {}); });
  fireEvent.click(refuse);
  await waitFor(() => expect(held).toBe(true));

  // As the document list's notice does: cancel the read in flight, then read again.
  await act(() => client.cancelQueries({ queryKey: NOTES_QUERY_KEY }));
  server.notebooks = [];
  fetch.mockImplementation(served);
  await act(() => client.invalidateQueries({ queryKey: NOTES_QUERY_KEY }));

  expect(await screen.findByText('Viewing with linkKey')).toBeInTheDocument();
  await waitFor(() => expect(router.state.navigation.state).toBe('idle'));
  expect(router.state.location.pathname).toBe('/n/trip');
});

it('returns Home with a notice when a notebook shared again after its link view refuses the connection', async () => {
  const { server } = serveNotebooks([]);
  renderRoute('/n/trip', 'linkKey');
  await screen.findByText('Viewing with linkKey');

  server.notebooks = [{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }];
  await act(() => client.invalidateQueries({ queryKey: NOTES_QUERY_KEY }));
  fireEvent.click(await screen.findByRole('button', { name: 'Refuse document connection' }));

  expect(await screen.findByText('Home {"notebookUnavailable":true}')).toBeInTheDocument();
});

it('opens an unlisted notebook through its link', async () => {
  serveNotebooks([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  renderRoute('/n/other', 'linkKey');

  expect(await screen.findByText('Viewing with linkKey')).toBeInTheDocument();
});

it('keeps leaving without a notice when collaboration refuses the notebook it deleted', async () => {
  serveNotebooks([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  renderRoute('/n/trip');
  fireEvent.click(await screen.findByRole('button', { name: 'Deleted' }));
  fireEvent.click(screen.getByRole('button', { name: 'Refuse document connection' }));

  expect(await screen.findByText('Home null')).toBeInTheDocument();
});

it('reports the notebook list with Retry when it doesn\'t load', async () => {
  serveNotebooks([]);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 500 })));
  renderRoute('/n/other');

  expect(await screen.findByText('Couldn’t load your notebooks')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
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

async function readListThenReopen(notebooks: Parameters<typeof serveNotebooks>[0]) {
  localStorage.setItem('remdo-authenticated-session', '1');
  serveNotebooks(notebooks);
  renderRoute('/n/trip');
  await waitFor(() => expect(localStorage.getItem('remdo-notebook-list')).not.toBeNull());
  unmountRoute();
  newClient();
}

it('opens a notebook offline from the list last read', async () => {
  await readListThenReopen([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  goOffline();
  renderRoute('/n/trip');

  expect(await screen.findByText('notebook trip zoomed to null')).toBeInTheDocument();
});

it('reports the notebook list unavailable offline when no list was read', async () => {
  goOffline();
  renderRoute('/n/trip');

  expect(await screen.findByText('Your notebook list isn’t available offline yet')).toBeInTheDocument();
});

it('reports the notebook list unavailable offline when another account read the list', async () => {
  await readListThenReopen([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  localStorage.setItem('remdo-notebook-list', localStorage.getItem('remdo-notebook-list')!.replace('"alice"', '"bob"'));
  goOffline();
  renderRoute('/n/trip');

  expect(await screen.findByText('Your notebook list isn’t available offline yet')).toBeInTheDocument();
});

it('reports the notebook list unavailable when the server refuses it, whatever was read before', async () => {
  await readListThenReopen([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 401 })));
  renderRoute('/n/trip');

  expect(await screen.findByText('Couldn’t load your notebooks')).toBeInTheDocument();
});

it('opens a notebook created since the list was last read', async () => {
  await readListThenReopen([]);
  serveNotebooks([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  renderRoute('/n/trip');

  expect(await screen.findByText('notebook trip zoomed to null')).toBeInTheDocument();
});

it('opens a notebook the list cached before it was created', async () => {
  const { server } = serveNotebooks([]);
  const router = renderRoute('/n/other');
  expect(await screen.findByText('Home {"notebookUnavailable":true}')).toBeInTheDocument();

  server.notebooks = [{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }];
  await act(() => router.navigate('/n/trip'));

  expect(await screen.findByText('notebook trip zoomed to null')).toBeInTheDocument();
  // Outlasts Home's loader, which would hold a redirect back.
  await act(() => new Promise((resolve) => { setTimeout(resolve, 100); }));
  expect(router.state.location.pathname).toBe('/n/trip');
});

it('opens a listed notebook when only its sharing fails to load', async () => {
  serveNotebooks([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  const serve = globalThis.fetch;
  let listRead: () => void = () => {};
  const listReady = new Promise<void>((resolve) => { listRead = resolve; });
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/notebooks') return new Response(null, { status: 500 });
    if (pathname === '/api/notes/me') await listReady;
    return serve(request);
  }));
  renderRoute('/n/trip');
  await waitFor(() => expect(client.getQueryState([...NOTES_QUERY_KEY, 'sharing'])?.status).toBe('error'));
  await act(() => new Promise((resolve) => { setTimeout(resolve, 0); }));

  listRead();

  expect(await screen.findByText('notebook trip zoomed to null')).toBeInTheDocument();
});

it('returns Home with a notice when the open notebook leaves the list', async () => {
  const { server } = serveNotebooks([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  renderRoute('/n/trip');
  await screen.findByText('notebook trip zoomed to null');

  server.notebooks = [];
  await act(() => client.invalidateQueries({ queryKey: NOTES_QUERY_KEY }));

  expect(await screen.findByText('Home {"notebookUnavailable":true}')).toBeInTheDocument();
});

it('returns Home without a notice, in place of its entry, after the view deletes its notebook', async () => {
  const { server } = serveNotebooks([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  const router = renderRoute('/n/trip');
  const deleted = await screen.findByRole('button', { name: 'Deleted' });

  server.notebooks = [];
  await act(async () => {
    await client.refetchQueries({ queryKey: NOTES_QUERY_KEY });
    fireEvent.click(deleted);
  });

  expect(await screen.findByText('Home null')).toBeInTheDocument();
  expect(router.state.historyAction).toBe('REPLACE');
});

it('still reports the notebook leaving after another navigation supersedes deleting it', async () => {
  const { server } = serveNotebooks([{ id: 'trip', text: 'Trip', sharedBy: null, members: [] }]);
  const router = renderRoute('/n/trip');
  fireEvent.click(await screen.findByRole('button', { name: 'Deleted' }));
  await act(() => router.navigate('/n/trip_note1'));
  await screen.findByText('notebook trip zoomed to note1');

  server.notebooks = [];
  await act(() => client.invalidateQueries({ queryKey: NOTES_QUERY_KEY }));

  expect(await screen.findByText('Home {"notebookUnavailable":true}')).toBeInTheDocument();
});
