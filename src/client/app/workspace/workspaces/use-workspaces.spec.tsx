import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { writeStoredCurrentUserBootstrap } from '#client/app/user-data/current-user-bootstrap-storage';
import { createUserDataRuntime, NOTES_QUERY_KEY } from '#client/app/user-data/stored-user-data';
import { UserDataContext } from '#client/app/user-data/user-data';
import type { NoteRead } from './notes-api';
import { TestAccountProvider } from '#tests';
import { useWorkspaces } from './use-workspaces';

let client: QueryClient;
beforeEach(() => { client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); });
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });


function wrapper({ children }: { children: ReactNode }) {
  return <TestAccountProvider client={client}>{children}</TestAccountProvider>;
}

function serveAccount(canUseWorkspaces = true) {
  const fetch = vi.fn(async (request: Request) => {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/current-user') return Response.json({ userId: 'alice', canUseWorkspaces });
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

it('lists the account workspaces when the current user can use them', async () => {
  writeStoredCurrentUserBootstrap(JSON.stringify({ userId: 'alice', canUseWorkspaces: true }));
  serveAccount();

  const { result } = renderHook(useWorkspaces, { wrapper });

  await waitFor(() => expect(result.current.workspaces).toHaveLength(1));
  const [workspace] = result.current.workspaces;
  expect(workspace!.getText()).toBe('Trip');
});

it('reads no notes for a user without workspace access', async () => {
  writeStoredCurrentUserBootstrap(JSON.stringify({ userId: 'alice', canUseWorkspaces: false }));
  const fetch = serveAccount(false);

  const { result } = renderHook(useWorkspaces, { wrapper });

  expect(result.current).toMatchObject({ workspaces: [], enabled: false, loading: false });
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  expect(fetch.mock.calls.map(([request]) => new URL(request.url).pathname)).toEqual(['/api/current-user']);
});

it('reports loading until a first sign-in learns the account can use workspaces', async () => {
  let reportAccess!: () => void;
  const reported = new Promise<void>((resolve) => { reportAccess = resolve; });
  const fetch = serveAccount();
  const served = fetch.getMockImplementation()!;
  fetch.mockImplementation(async (request: Request) => {
    if (new URL(request.url).pathname === '/api/current-user') await reported;
    return served(request);
  });

  const { result } = renderHook(useWorkspaces, { wrapper });

  expect(result.current).toMatchObject({ workspaces: [], loading: true });
  reportAccess();
  await waitFor(() => expect(result.current.workspaces).toHaveLength(1));
  expect(result.current.loading).toBe(false);
});

it('resolves a change once the listed workspaces reflect it', async () => {
  writeStoredCurrentUserBootstrap(JSON.stringify({ userId: 'alice', canUseWorkspaces: true }));
  let name = 'Trip';
  let reads = 0;
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/config') return Response.json({ csrfCookieName: 'csrftoken' });
    if (pathname === '/api/current-user') return Response.json({ userId: 'alice', canUseWorkspaces: true });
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

it('keeps a newer list a notice read while the change confirmed it', async () => {
  writeStoredCurrentUserBootstrap(JSON.stringify({ userId: 'alice', canUseWorkspaces: true }));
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
    if (pathname === '/api/current-user') return Response.json({ userId: 'alice', canUseWorkspaces: true });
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
});

it('leaves the cache alone when the session ends during a member addition', async () => {
  writeStoredCurrentUserBootstrap(JSON.stringify({ userId: 'alice', canUseWorkspaces: true }));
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
