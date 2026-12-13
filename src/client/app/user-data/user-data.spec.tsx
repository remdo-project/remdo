import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { createUserDataRuntime, NOTES_QUERY_KEY, resetUserDataRuntime } from './stored-user-data';
import UserDataRuntimeBoundary from './UserDataRuntimeBoundary';
import { getCachedCurrentUserBootstrap } from './current-user-bootstrap';
import { UserDataContext } from './user-data';
import Home from '#client/app/notebook/Home';
import { NOTEBOOK_UNAVAILABLE_STATE } from '#client/app/notebook/notebooks/notebook-unavailable';
import { TestMantineProvider } from '#tests';

vi.mock('#client/app/session/client', () => ({
  hasRememberedSession: () => false,
}));
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

function wrapperFor(runtime: ReturnType<typeof createUserDataRuntime>) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={runtime.client}>
        <UserDataContext value={runtime}>{children}</UserDataContext>
      </QueryClientProvider>
    );
  };
}

it('stores the current-user bootstrap once the account runtime starts', async () => {
  vi.stubGlobal('WebSocket', class extends EventTarget { close() {} });
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(Response.json({ userId: 'alice' }))));
  const view = render(<UserDataRuntimeBoundary userId="alice"><p>Signed in</p></UserDataRuntimeBoundary>);
  onTestFinished(() => { view.unmount(); resetUserDataRuntime(); });

  await vi.waitFor(() => expect(getCachedCurrentUserBootstrap()).toEqual({ userId: 'alice' }));
});

const accountListing = (notebooks: { ref: string; text: string }[]) => Response.json({
  ref: 'me', kind: 'account', text: 'alice@example.test', operations: ['read'],
  children: notebooks.map(({ ref, text }) => ({ ref, kind: 'notebook', text, operations: ['read'], version: 'v' })),
});

it('keeps Home usable while the notebook list is unavailable and retries the failed listing', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const runtime = createUserDataRuntime('alice', client);
  let release!: (response: Response) => void;
  let listing = new Promise<Response>(resolve => { release = resolve; });
  vi.stubGlobal('fetch', vi.fn((request: Request) => {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/current-user') return Promise.resolve(Response.json({ userId: 'alice' }));
    if (pathname === '/api/notebooks') return Promise.resolve(Response.json([]));
    return listing;
  }));
  const Wrapper = wrapperFor(runtime);
  const view = render(<Wrapper><TestMantineProvider><MemoryRouter><Home /></MemoryRouter></TestMantineProvider></Wrapper>);
  onTestFinished(() => { view.unmount(); runtime.dispose(); });

  expect(screen.getByRole('heading', { name: 'Home' })).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();
  await act(async () => release(new Response(null, { status: 503 })));
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load your notebooks');

  listing = Promise.resolve(accountListing([{ ref: 'research', text: 'Research' }]));
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('button', { name: 'Research' })).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('keeps listed notebooks visible through a Home refresh failure and retries with current names', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const runtime = createUserDataRuntime('alice', client);
  let unavailable = false;
  let text = 'Research';
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/current-user') return Response.json({ userId: 'alice' });
    if (unavailable) return new Response(null, { status: 503 });
    return pathname === '/api/notebooks' ? Response.json([]) : accountListing([{ ref: 'research', text }]);
  }));
  const Wrapper = wrapperFor(runtime);
  const view = render(<Wrapper><TestMantineProvider><MemoryRouter><Home /></MemoryRouter></TestMantineProvider></Wrapper>);
  onTestFinished(() => { view.unmount(); runtime.dispose(); });
  expect(await screen.findByRole('button', { name: 'Research' })).toBeInTheDocument();

  unavailable = true;
  await act(async () => { await client.refetchQueries({ queryKey: NOTES_QUERY_KEY }); });
  expect(await screen.findByRole('region', { name: 'Couldn’t refresh notebooks' })).toHaveTextContent('Showing the list already on this device.');
  expect(screen.getByRole('button', { name: 'Research' })).toBeInTheDocument();

  unavailable = false;
  text = 'Recovered research';
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('button', { name: text })).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Couldn’t refresh notebooks' })).toBeNull();
});

it.each(['Dismiss', 'Retry'])('keeps independent Home notices visible when the user selects %s', async (action) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const runtime = createUserDataRuntime('alice', client);
  let loadFailed = true;
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const path = new URL(request.url).pathname;
    if (path === '/api/current-user') return Response.json({ userId: 'alice' });
    if (path === '/api/notes/me') return loadFailed ? new Response(null, { status: 503 }) : accountListing([]);
    return Response.json([]);
  }));
  const Wrapper = wrapperFor(runtime);
  const view = render(
    <Wrapper>
      <TestMantineProvider>
        <MemoryRouter>
          <Link state={NOTEBOOK_UNAVAILABLE_STATE} to="/">Open gone</Link>
          <Home />
        </MemoryRouter>
      </TestMantineProvider>
    </Wrapper>,
  );
  onTestFinished(() => { view.unmount(); runtime.dispose(); });

  fireEvent.click(screen.getByRole('link', { name: 'Open gone' }));

  const loadError = await screen.findByRole('alert', { name: 'Couldn’t load your notebooks' });
  const unavailable = screen.getByRole('alert', { name: 'This notebook is no longer available.' });
  expect(screen.getAllByRole('alert')).toEqual([loadError, unavailable]);
  expect(loadError).toBeVisible();
  expect(unavailable).toBeVisible();

  loadFailed = false;
  fireEvent.click(screen.getByRole('button', { name: action }));
  const [cleared, remaining] = action === 'Retry' ? [loadError, unavailable] : [unavailable, loadError];
  await vi.waitFor(() => expect(cleared).not.toBeInTheDocument());
  expect(remaining).toBeVisible();
});
