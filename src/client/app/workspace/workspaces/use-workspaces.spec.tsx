import type { ReactNode } from 'react';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { createUserDataRuntime, NOTES_QUERY_KEY } from '#client/app/user-data/stored-user-data';
import { UserDataContext } from '#client/app/user-data/user-data';
import type { NoteRead } from './notes-api';
import { TestAccountProvider } from '#tests';
import { useWorkspaces } from './use-workspaces';

let client: QueryClient;
beforeEach(() => { client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); });
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});


function wrapper({ children }: { children: ReactNode }) {
  return <TestAccountProvider client={client}>{children}</TestAccountProvider>;
}

function serveAccount() {
  const fetch = vi.fn(async (request: Request) => {
    const { pathname } = new URL(request.url);
    return pathname === '/api/workspaces' ? Response.json([]) : Response.json({
    ref: 'me', kind: 'account', text: 'a@example.test', operations: ['read', 'insert'],
    children: [{
      ref: 'w1', kind: 'workspace', text: 'Trip', operations: ['read', 'delete', 'setText'], version: 'v',
      children: [{ ref: 'w1/README.md', kind: 'document', text: 'README', operations: ['read', 'setContent'], version: null }],
    }],
    });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

it('lists the account\'s workspaces', async () => {
  serveAccount();

  const { result } = renderHook(useWorkspaces, { wrapper });

  await waitFor(() => expect(result.current.workspaces).toHaveLength(1));
  const [workspace] = result.current.workspaces;
  expect(workspace!.getText()).toBe('Trip');
});

it('reports loading until the account\'s list arrives', async () => {
  let reportList!: () => void;
  const reported = new Promise<void>((resolve) => { reportList = resolve; });
  const fetch = serveAccount();
  const served = fetch.getMockImplementation()!;
  fetch.mockImplementation(async (request: Request) => {
    if (new URL(request.url).pathname === '/api/notes/me') await reported;
    return served(request);
  });

  const { result } = renderHook(useWorkspaces, { wrapper });

  expect(result.current).toMatchObject({ workspaces: [], loading: true });
  reportList();
  await waitFor(() => expect(result.current.workspaces).toHaveLength(1));
  expect(result.current.loading).toBe(false);
});

it('resolves a change once the listed workspaces reflect it', async () => {
  let name = 'Trip';
  let reads = 0;
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/config') return Response.json({ csrfCookieName: 'csrftoken' });
    if (pathname === '/api/workspaces') return Response.json([]);
    if (request.method === 'POST') {
      name = 'Lisbon';
      return Response.json({ results: [{ ref: 'w1' }], changes: [], revision: null, dryRun: false });
    }
    // The change's own notice rereads while the change confirms the list.
    if (++reads === 2) await client.cancelQueries({ queryKey: NOTES_QUERY_KEY });
    return Response.json({
      ref: 'me', kind: 'account', text: 'a@example.test', operations: ['read', 'insert'],
      children: [{
        ref: 'w1', kind: 'workspace', text: name, operations: ['read', 'delete', 'setText'], version: 'v',
        children: [{ ref: 'w1/README.md', kind: 'document', text: 'README', operations: ['read'], version: null }],
      }],
    });
  }));
  const { result } = renderHook(useWorkspaces, { wrapper });
  await waitFor(() => expect(result.current.workspaces).toHaveLength(1));

  await act(() => result.current.workspaces[0]!.rename('Lisbon'));

  expect(client.getQueryData<NoteRead>([...NOTES_QUERY_KEY, 'me'])?.children?.[0]?.text).toBe('Lisbon');
});

it('keeps a newer list a notice read while the change confirmed it, also for offline use', async () => {
  localStorage.setItem('remdo-authenticated-session', '1');
  let name = 'Trip';
  let reads = 0;
  const account = (text: string) => Response.json({
    ref: 'me', kind: 'account', text: 'a@example.test', operations: ['read', 'insert'],
    children: [{
      ref: 'w1', kind: 'workspace', text, operations: ['read', 'delete', 'setText'], version: text,
      children: [{ ref: 'w1/README.md', kind: 'document', text: 'README', operations: ['read'], version: null }],
    }],
  });
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/config') return Response.json({ csrfCookieName: 'csrftoken' });
    if (pathname === '/api/workspaces') return Response.json([]);
    if (request.method === 'POST') {
      name = 'Lisbon';
      return Response.json({ results: [{ ref: 'w1' }], changes: [], revision: null, dryRun: false });
    }
    if (++reads === 2) {
      // Another session renames again, and its notice's read lands before this one answers.
      const older = account(name);
      name = 'Porto';
      await client.refetchQueries({ queryKey: [...NOTES_QUERY_KEY, 'me'] });
      return older;
    }
    return account(name);
  }));
  const { result } = renderHook(useWorkspaces, { wrapper });
  await waitFor(() => expect(result.current.workspaces).toHaveLength(1));

  await act(() => result.current.workspaces[0]!.rename('Lisbon'));

  expect(client.getQueryData<NoteRead>([...NOTES_QUERY_KEY, 'me'])?.children?.[0]?.text).toBe('Porto');
  expect(JSON.parse(localStorage.getItem('remdo-workspace-list')!).list.children[0].text).toBe('Porto');
});

it('leaves the cache alone when the session ends during a member addition', async () => {
  const runtime = createUserDataRuntime('alice', client);
  let answer!: () => void;
  const answered = new Promise<void>((resolve) => { answer = resolve; });
  const fetch = serveAccount();
  const served = fetch.getMockImplementation()!;
  fetch.mockImplementation(async (request: Request) => {
    if (request.method !== 'POST') return served(request);
    await answered;
    return Response.json({ workspaceId: 'w1', memberUserId: 'bob', email: 'bob@example.test', name: 'Bob' });
  });
  const { result } = renderHook(useWorkspaces, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}><UserDataContext value={runtime}>{children}</UserDataContext></QueryClientProvider>
    ),
  });
  await waitFor(() => expect(result.current.workspaces).toHaveLength(1));

  const adding = result.current.workspaces[0]!.shareWith('bob@example.test');
  runtime.dispose();
  answer();

  await adding.catch(() => {});
  expect(client.getQueryCache().getAll()).toEqual([]);
});

it('stores no list read after the session ends', async () => {
  localStorage.setItem('remdo-authenticated-session', '1');
  const runtime = createUserDataRuntime('alice', client);
  let answer!: () => void;
  const answered = new Promise<void>((resolve) => { answer = resolve; });
  const fetch = serveAccount();
  const served = fetch.getMockImplementation()!;
  let read!: Promise<Response>;
  fetch.mockImplementation((request: Request) => {
    if (new URL(request.url).pathname !== '/api/notes/me') return served(request);
    read = answered.then(() => served(request));
    return read;
  });
  renderHook(useWorkspaces, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}><UserDataContext value={runtime}>{children}</UserDataContext></QueryClientProvider>
    ),
  });
  await waitFor(() => expect(read).toBeDefined());

  runtime.dispose();
  answer();
  await read;
  await act(() => new Promise((resolve) => { setTimeout(resolve, 0); }));

  expect(localStorage.getItem('remdo-workspace-list')).toBeNull();
});

it('fails at once offline when no list is stored', async () => {
  localStorage.setItem('remdo-authenticated-session', '1');
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
  onTestFinished(() => { Reflect.deleteProperty(navigator, 'onLine'); });
  const runtime = createUserDataRuntime('alice');
  const fetch = vi.fn(async (_request: Request): Promise<Response> => { throw new TypeError('Failed to fetch'); });
  vi.stubGlobal('fetch', fetch);
  const { result } = renderHook(useWorkspaces, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={runtime.client}><UserDataContext value={runtime}>{children}</UserDataContext></QueryClientProvider>
    ),
  });

  await waitFor(() => expect(result.current.listUnavailable).toBe(true), { timeout: 500 });
  expect(fetch.mock.calls.filter(([request]) => new URL(request.url).pathname === '/api/notes/me')).toHaveLength(1);
  runtime.dispose();
});

it.each([
  ['without a remembered session', {}],
  ['for another signed-in account', { 'remdo-authenticated-session': '1', 'remdo-current-user-bootstrap': '{"userId":"bob"}' }],
])('stores no list read %s', async (_case, stored: Record<string, string>) => {
  for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, value);
  serveAccount();

  const { result } = renderHook(useWorkspaces, { wrapper });

  await waitFor(() => expect(result.current.listed).toBe(true));
  expect(localStorage.getItem('remdo-workspace-list')).toBeNull();
});

it('reports no error offline when no list is stored', async () => {
  localStorage.setItem('remdo-authenticated-session', '1');
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
  onlineManager.setOnline(false);
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
  onTestFinished(() => {
    onlineManager.setOnline(true);
    Reflect.deleteProperty(navigator, 'onLine');
  });

  const { result } = renderHook(useWorkspaces, { wrapper });

  await waitFor(() => expect(result.current.listUnavailable).toBe(true));
  expect(result.current.error).toBeNull();
});

it('reports an unreachable server while online, with no list stored', async () => {
  localStorage.setItem('remdo-authenticated-session', '1');
  const fetch = serveAccount();
  const served = fetch.getMockImplementation()!;
  fetch.mockImplementation(async (request: Request) => {
    if (new URL(request.url).pathname === '/api/notes/me') throw new TypeError('Failed to fetch');
    return served(request);
  });

  const { result } = renderHook(useWorkspaces, { wrapper });

  await waitFor(() => expect(result.current.error).toBeInstanceOf(TypeError));
});
