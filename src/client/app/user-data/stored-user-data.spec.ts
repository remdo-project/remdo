import { onlineManager, QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUserDataRuntime, getUserDataRuntime, NOTES_QUERY_KEY, resetUserDataRuntime } from './stored-user-data';
import { NoteUnavailableError } from '#note-sdk';
import type { UserDataRuntime } from './stored-user-data';

const runtimes: UserDataRuntime[] = [];
function account(userId = 'alice') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const runtime = createUserDataRuntime(userId, client);
  runtimes.push(runtime);
  return runtime;
}

function documentRequests(handler: (request: Request) => Response | Promise<Response>, userId = 'alice') {
  vi.stubGlobal('fetch', vi.fn((request: Request) => {
    if (new URL(request.url).pathname === '/api/current-user') {
      return Promise.resolve(Response.json({ userId }));
    }
    return Promise.resolve(handler(request));
  }));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((release) => { resolve = release; });
  return { promise, resolve };
}

beforeEach(() => { localStorage.clear(); });
afterEach(() => {
  for (const runtime of runtimes.splice(0)) {
    runtime.dispose();
  }
  resetUserDataRuntime();
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});

describe('account metadata', () => {
  it('distinguishes unavailable metadata from a loaded empty inventory and keeps cached data through refresh failures', async () => {
    const runtime = account();
    const response = deferred<Response>();
    documentRequests(() => response.promise);
    const listing = runtime.client.query(runtime.documentsQuery);
    expect(() => runtime.userData.documents.getChildren()).toThrow(NoteUnavailableError);
    expect(() => runtime.userData.documents.getById('missing')).toThrow(NoteUnavailableError);

    response.resolve(new Response(null, { status: 503 }));
    await expect(listing).rejects.toThrow('Request failed: 503');
    expect(() => runtime.userData.documents.getChildren()).toThrow(NoteUnavailableError);
    expect(() => runtime.userData.documents.getById('missing')).toThrow(NoteUnavailableError);

    documentRequests(() => Response.json([]));
    await runtime.client.query(runtime.documentsQuery);
    expect(runtime.userData.documents.getChildren()).toEqual([]);
    expect(runtime.userData.documents.getById('missing')).toBeNull();

    runtime.client.setQueryData(runtime.documentsQuery.queryKey, [{ id: 'cached', title: 'Saved locally' }]);
    documentRequests(() => new Response(null, { status: 503 }));
    await expect(runtime.client.query(runtime.documentsQuery)).rejects.toThrow('Request failed: 503');
    expect(runtime.userData.documents.getById('cached')?.getText()).toBe('Saved locally');
    expect(runtime.userData.documents.getChildren().map((document) => document.getId())).toEqual(['cached']);
    expect(runtime.userData.documents.getById('missing')).toBeNull();
  });

  it('notifies retained document references when their cached inventory becomes unavailable', () => {
    const runtime = account();
    runtime.client.setQueryData(runtime.documentsQuery.queryKey, [{ id: 'cached', title: 'Saved locally' }]);
    const document = runtime.userData.documentRef('cached');
    const unavailable = vi.fn();
    const unsubscribe = document.subscribe(() => {
      try { document.getText(); }
      catch (error) {
        if (!(error instanceof NoteUnavailableError)) throw error;
        unavailable();
      }
    });

    runtime.client.removeQueries({ queryKey: runtime.documentsQuery.queryKey });

    expect(unavailable).toHaveBeenCalled();
    expect(() => document.getText()).toThrow(NoteUnavailableError);
    unsubscribe();
  });

  it('lists documents while the account bootstrap is still pending', async () => {
    const runtime = account();
    const bootstrapResponse = deferred<Response>();
    vi.stubGlobal('fetch', vi.fn((request: Request) => new URL(request.url).pathname === '/api/current-user'
      ? bootstrapResponse.promise
      : Promise.resolve(Response.json([{ id: 'starter', title: 'New Document' }]))));
    const bootstrap = runtime.client.query(runtime.bootstrapQuery);
    await runtime.client.query(runtime.documentsQuery);
    expect(runtime.userData.documents.getById('starter')?.getText()).toBe('New Document');
    bootstrapResponse.resolve(Response.json({ userId: 'alice' }));
    await bootstrap;
  });

  it('recovers from a failed initial listing using the same query and SDK adapter', async () => {
    const runtime = account();
    documentRequests(() => new Response(null, { status: 503 }));
    await expect(runtime.client.query(runtime.documentsQuery)).rejects.toThrow('Request failed: 503');
    expect(runtime.client.getQueryState(runtime.documentsQuery.queryKey)?.error).not.toBeNull();

    documentRequests(() => Response.json([{ id: 'aliceDoc', title: 'Research' }]));
    await runtime.client.query(runtime.documentsQuery);
    expect(runtime.client.getQueryState(runtime.documentsQuery.queryKey)?.error).toBeNull();
    expect(runtime.userData.documents.getById('aliceDoc')?.getText()).toBe('Research');
  });

  it('uses the same cache for query subscribers and the note SDK, including creation', async () => {
    const runtime = account();
    documentRequests(async (request) => {
      if (request.method === 'POST') {
        const { title } = await request.json() as { title: string };
        return Response.json({ id: 'created', title }, { status: 201 });
      }
      return Response.json([{ id: 'aliceDoc', title: 'Research' }]);
    });
    await Promise.all([runtime.client.query(runtime.bootstrapQuery), runtime.client.query(runtime.documentsQuery)]);
    const created = await runtime.userData.documents.create('Research');
    expect(created.getText()).toBe('Research');
    expect(runtime.userData.documents.getById('created')?.getText()).toBe('Research');
  });

  it('shows the new name in the listing after a rename', async () => {
    const runtime = account();
    documentRequests((request) => request.method === 'PUT'
      ? Response.json({ id: 'shared', title: 'Quarterly plan' })
      : Response.json([{ id: 'shared', title: 'Shared' }]));
    await runtime.client.query(runtime.documentsQuery);

    await runtime.userData.documents.getById('shared')!.rename('Quarterly plan');

    expect(runtime.userData.documents.getById('shared')!.getText()).toBe('Quarterly plan');
  });

  it('keeps the stored name when the source rejects a rename', async () => {
    const runtime = account();
    documentRequests((request) => request.method === 'PUT'
      ? new Response(null, { status: 404 })
      : Response.json([{ id: 'shared', title: 'Shared' }]));
    await runtime.client.query(runtime.documentsQuery);

    await expect(runtime.userData.documents.getById('shared')!.rename('Quarterly plan'))
      .rejects.toThrow('This document is no longer available.');
    expect(runtime.userData.documents.getById('shared')!.getText()).toBe('Shared');
  });

  it('explains a rejected over-long name instead of inviting an identical retry', async () => {
    const runtime = account();
    documentRequests((request) => request.method === 'PUT'
      ? Response.json({ title: ['Ensure this field has no more than 500 characters.'] }, { status: 400 })
      : Response.json([{ id: 'shared', title: 'Shared' }]));
    await runtime.client.query(runtime.documentsQuery);

    await expect(runtime.userData.documents.getById('shared')!.rename('x'.repeat(501)))
      .rejects.toThrow('Use a shorter name, up to 500 characters.');
    expect(runtime.userData.documents.getById('shared')!.getText()).toBe('Shared');
  });

  it('reports a rejection it cannot attribute to length without blaming length', async () => {
    const runtime = account();
    documentRequests((request) => request.method === 'PUT'
      ? Response.json({ title: ['This field may not be blank.'] }, { status: 400 })
      : Response.json([{ id: 'shared', title: 'Shared' }]));
    await runtime.client.query(runtime.documentsQuery);

    await expect(runtime.userData.documents.getById('shared')!.rename('Quarterly plan'))
      .rejects.toThrow('That name was rejected. Try a different one.');
  });

  it('reports an unexpected rename failure in readable terms', async () => {
    const runtime = account();
    documentRequests((request) => request.method === 'PUT'
      ? new Response(null, { status: 500 })
      : Response.json([{ id: 'shared', title: 'Shared' }]));
    await runtime.client.query(runtime.documentsQuery);

    await expect(runtime.userData.documents.getById('shared')!.rename('Quarterly plan'))
      .rejects.toThrow('Could not rename the document. Please retry.');
    expect(runtime.userData.documents.getById('shared')!.getText()).toBe('Shared');
  });

  it('notifies document observers when the listing changes', async () => {
    const runtime = account();
    documentRequests((request) => request.method === 'PUT'
      ? Response.json({ id: 'shared', title: 'Quarterly plan' })
      : Response.json([{ id: 'shared', title: 'Shared' }]));
    await runtime.client.query(runtime.documentsQuery);
    const document = runtime.userData.documents.getById('shared')!;
    const titles: string[] = [];
    const unsubscribe = document.subscribe(() => titles.push(document.getText()));

    await document.rename('Quarterly plan');
    runtime.client.setQueryData(runtime.documentsQuery.queryKey, [{ id: 'shared', title: 'Elsewhere' }]);
    unsubscribe();
    runtime.client.setQueryData(runtime.documentsQuery.queryKey, [{ id: 'shared', title: 'Unobserved' }]);

    expect(titles).toContain('Quarterly plan');
    expect(titles.at(-1)).toBe('Elsewhere');
  });

  it('drops a deleted document from the listing, including one already gone', async () => {
    const runtime = account();
    const listing = [
      { id: 'kept', title: 'Kept', deletable: true },
      { id: 'draft', title: 'Draft', deletable: true },
      { id: 'gone', title: 'Gone', deletable: true },
    ];
    documentRequests((request) => {
      if (request.method !== 'DELETE') return Response.json(listing);
      return new Response(null, { status: new URL(request.url).pathname.endsWith('/gone') ? 404 : 204 });
    });
    await runtime.client.query(runtime.documentsQuery);

    expect(runtime.userData.documents.getById('draft')!.canDelete()).toBe(true);
    await runtime.userData.documents.getById('draft')!.delete();
    await runtime.userData.documents.getById('gone')!.delete();

    expect(runtime.userData.documents.getChildren().map((document) => document.getId())).toEqual(['kept']);
  });

  it('keeps a document the source refuses to delete', async () => {
    const runtime = account();
    documentRequests((request) => request.method === 'DELETE'
      ? new Response(null, { status: 403 })
      : Response.json([{ id: 'shared', title: 'Shared', deletable: false }]));
    await runtime.client.query(runtime.documentsQuery);

    expect(runtime.userData.documents.getById('shared')!.canDelete()).toBe(false);
    await expect(runtime.userData.documents.getById('shared')!.delete())
      .rejects.toThrow('Could not delete the document. Please retry.');
    expect(runtime.userData.documents.getById('shared')).not.toBeNull();
  });

  it('keeps a successful creation when the following background listing fails', async () => {
    const runtime = account();
    let refreshFails = false;
    documentRequests((request) => {
      if (request.method === 'POST') {
        refreshFails = true;
        return Response.json({ id: 'created', title: 'Research' }, { status: 201 });
      }
      return refreshFails ? new Response(null, { status: 503 }) : Response.json([]);
    });
    const observer = new QueryObserver(runtime.client, runtime.documentsQuery);
    const refresh = deferred<void>();
    const unsubscribe = observer.subscribe((result) => { if (result.isError) { refresh.resolve(); } });
    await runtime.client.query(runtime.documentsQuery);
    const created = await runtime.userData.documents.create('Research');
    await refresh.promise;
    expect(created.getId()).toBe('created');
    expect(runtime.userData.documents.getById('created')?.getText()).toBe('Research');
    expect(observer.getCurrentResult().error?.message).toBe('Request failed: 503');
    unsubscribe();
  });

  it('rejects offline creation immediately without queueing an intent for reconnect', async () => {
    const runtime = account();
    onlineManager.setOnline(false);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    await expect(runtime.userData.documents.create('Research')).rejects.toThrow('offline');
    expect(() => runtime.userData.documents.getChildren()).toThrow(NoteUnavailableError);
  });

  it('cannot restore a departed account from a late listing', async () => {
    const alice = account();
    const response = deferred<Response>();
    const started = deferred<void>();
    documentRequests(() => { started.resolve(); return response.promise; });
    const load = alice.client.query(alice.documentsQuery).catch(() => {});
    await started.promise;
    alice.dispose();
    const bob = account('bob');
    documentRequests(() => Response.json([{ id: 'bobHome', title: 'Bob' }]), 'bob');
    await bob.client.query(bob.documentsQuery);
    response.resolve(Response.json([{ id: 'aliceDoc', title: 'Alice' }]));
    await load;
    expect(() => alice.userData.documents.getChildren()).toThrow(NoteUnavailableError);
    expect(bob.userData.documents.getChildren().map((doc) => doc.getId())).toEqual(['bobHome']);
  });

  it('rejects a late creation after logout and cannot refill either account cache', async () => {
    const alice = account();
    const response = deferred<Response>();
    const started = deferred<void>();
    documentRequests(() => { started.resolve(); return response.promise; });
    const creation = alice.userData.documents.create('Private');
    const rejected = expect(creation).rejects.toThrow();
    await started.promise;
    alice.dispose();
    const bob = account('bob');
    response.resolve(Response.json({ id: 'private', title: 'Private' }, { status: 201 }));
    await rejected;
    expect(() => alice.userData.documents.getChildren()).toThrow(NoteUnavailableError);
    expect(() => bob.userData.documents.getChildren()).toThrow(NoteUnavailableError);
    await expect(alice.userData.documents.create('Another')).rejects.toThrow();
  });

  it('retires the previous account immediately when the authenticated boundary changes identity', () => {
    const alice = getUserDataRuntime('alice');
    alice.client.setQueryData(alice.documentsQuery.queryKey, [{ id: 'private', title: 'Private' }]);
    const bob = getUserDataRuntime('bob');
    expect(() => alice.userData.documents.getChildren()).toThrow(NoteUnavailableError);
    expect(() => bob.userData.documents.getChildren()).toThrow(NoteUnavailableError);
    expect(bob.client).not.toBe(alice.client);
  });
});

describe('document-list change stream', () => {
  class FakeWebSocket extends EventTarget {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSED = 3;
    static opened: FakeWebSocket[] = [];
    readyState = FakeWebSocket.CONNECTING;
    constructor(readonly url: URL) {
      super();
      FakeWebSocket.opened.push(this);
    }

    connect() {
      this.readyState = FakeWebSocket.OPEN;
      this.dispatchEvent(new Event('open'));
    }

    send(data: string) { this.dispatchEvent(new MessageEvent('message', { data })); }
    close() {
      this.readyState = FakeWebSocket.CLOSED;
      this.dispatchEvent(new Event('close'));
    }
  }

  const runtimeCleanup: Array<() => void> = [];
  function watchedAccount(titles: string[]) {
    const runtime = account();
    let listings = 0;
    documentRequests(() => Response.json([{ id: 'shared', title: titles[Math.min(listings++, titles.length - 1)] }]));
    runtimeCleanup.push(new QueryObserver(runtime.client, runtime.documentsQuery).subscribe(() => {}));
    const stop = runtime.watchDocumentList();
    const title = () => runtime.userData.documents.getById('shared')?.getText();
    return { runtime, stop, title, listings: () => listings };
  }

  beforeEach(() => {
    FakeWebSocket.opened = [];
    vi.stubGlobal('WebSocket', FakeWebSocket);
  });
  afterEach(() => {
    for (const cleanup of runtimeCleanup.splice(0)) cleanup();
    vi.useRealTimers();
  });

  it('rereads the list when another source reports a change', async () => {
    const { title } = watchedAccount(['Draft', 'Renamed elsewhere']);
    await vi.waitFor(() => expect(title()).toBe('Draft'));
    expect(FakeWebSocket.opened.map((socket) => socket.url.href))
      .toEqual([`ws://${location.host}/collaboration?document-list`]);

    FakeWebSocket.opened[0]!.send('changed');
    await vi.waitFor(() => expect(title()).toBe('Renamed elsewhere'));
  });

  it('rereads once for a burst of notices', async () => {
    const { title, listings } = watchedAccount(['Draft', 'Changed', 'Changed again']);
    await vi.waitFor(() => expect(title()).toBe('Draft'));
    const before = listings();
    vi.useFakeTimers();

    for (let notice = 0; notice < 3; notice += 1) FakeWebSocket.opened[0]!.send('changed');
    await vi.advanceTimersByTimeAsync(1000);

    await vi.waitFor(() => expect(title()).toBe('Changed'));
    expect(listings()).toBe(before + 1);
  });

  it('lets a reread land while notices keep arriving, then rereads once more', async () => {
    const runtime = account();
    const held = deferred<Response>();
    let listings = 0;
    documentRequests(() => {
      listings += 1;
      if (listings === 2) return held.promise;
      return Response.json([{ id: 'shared', title: listings === 1 ? 'Draft' : 'Latest' }]);
    });
    runtimeCleanup.push(new QueryObserver(runtime.client, runtime.documentsQuery).subscribe(() => {}));
    runtime.watchDocumentList();
    const title = () => runtime.userData.documents.getById('shared')?.getText();
    await vi.waitFor(() => expect(title()).toBe('Draft'));

    FakeWebSocket.opened[0]!.send('changed');
    await vi.waitFor(() => expect(listings).toBe(2));
    FakeWebSocket.opened[0]!.send('changed');
    FakeWebSocket.opened[0]!.send('changed');
    held.resolve(Response.json([{ id: 'shared', title: 'Landed' }]));

    await vi.waitFor(() => expect(title()).toBe('Latest'));
    expect(listings).toBe(3);
  });

  it('rereads held notes when another source reports a change', async () => {
    const { runtime, title } = watchedAccount(['Draft']);
    let reads = 0;
    runtimeCleanup.push(new QueryObserver(runtime.client, {
      queryKey: [...NOTES_QUERY_KEY, 'me'],
      queryFn: () => ++reads,
    }).subscribe(() => {}));
    await vi.waitFor(() => expect([title(), reads]).toEqual(['Draft', 1]));

    FakeWebSocket.opened[0]!.send('changed');
    await vi.waitFor(() => expect(reads).toBe(2));
  });

  it('rereads the list when the stream connects, covering changes missed while disconnected', async () => {
    const { title } = watchedAccount(['Draft', 'Renamed while offline']);
    await vi.waitFor(() => expect(title()).toBe('Draft'));

    FakeWebSocket.opened[0]!.connect();
    await vi.waitFor(() => expect(title()).toBe('Renamed while offline'));
  });

  it('rereads a listing already in flight when the stream connects', async () => {
    const runtime = account();
    const staleListing = deferred<Response>();
    let listings = 0;
    documentRequests(() => listings++ === 0
      ? staleListing.promise
      : Response.json([{ id: 'shared', title: 'Renamed while disconnected' }]));
    runtimeCleanup.push(new QueryObserver(runtime.client, runtime.documentsQuery).subscribe(() => {}));
    runtime.watchDocumentList();
    await vi.waitFor(() => expect(listings).toBe(1));

    FakeWebSocket.opened[0]!.connect();
    staleListing.resolve(Response.json([{ id: 'shared', title: 'Draft' }]));
    await vi.waitFor(() => expect(runtime.userData.documents.getById('shared')?.getText())
      .toBe('Renamed while disconnected'));
  });

  it('treats a keepalive as liveness rather than a change', async () => {
    const { title, listings } = watchedAccount(['Draft', 'Renamed elsewhere']);
    await vi.waitFor(() => expect(title()).toBe('Draft'));
    vi.useFakeTimers();
    FakeWebSocket.opened[0]!.send('keepalive');
    await vi.advanceTimersByTimeAsync(1000);
    expect(listings()).toBe(1);
    expect(title()).toBe('Draft');
  });

  it('replaces a connected stream that falls silent', async () => {
    vi.useFakeTimers();
    watchedAccount(['Draft']);
    FakeWebSocket.opened[0]!.connect();
    await vi.advanceTimersByTimeAsync(74_000);
    FakeWebSocket.opened[0]!.send('keepalive');
    await vi.advanceTimersByTimeAsync(74_999);
    expect(FakeWebSocket.opened[0]!.readyState).toBe(FakeWebSocket.OPEN);

    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWebSocket.opened[0]!.readyState).toBe(FakeWebSocket.CLOSED);
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeWebSocket.opened).toHaveLength(2);
  });

  it('keeps watching a replacement stream when the replaced one reports its close late', async () => {
    vi.useFakeTimers();
    watchedAccount(['Draft']);
    const replaced = FakeWebSocket.opened[0]!;
    replaced.connect();
    replaced.close = () => { replaced.readyState = FakeWebSocket.CLOSED; };
    await vi.advanceTimersByTimeAsync(75_000 + 1000);
    FakeWebSocket.opened[1]!.connect();
    replaced.dispatchEvent(new Event('close'));

    await vi.advanceTimersByTimeAsync(75_000 + 1000);
    expect(FakeWebSocket.opened).toHaveLength(3);
  });

  it('reopens a closed stream after a growing delay', async () => {
    vi.useFakeTimers();
    watchedAccount(['Draft']);
    FakeWebSocket.opened[0]!.close();
    await vi.advanceTimersByTimeAsync(999);
    expect(FakeWebSocket.opened).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWebSocket.opened).toHaveLength(2);

    FakeWebSocket.opened[1]!.close();
    await vi.advanceTimersByTimeAsync(1999);
    expect(FakeWebSocket.opened).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWebSocket.opened).toHaveLength(3);
  });

  it('closes the stream without reopening when stopped or signed out', async () => {
    vi.useFakeTimers();
    const { stop } = watchedAccount(['Draft']);
    FakeWebSocket.opened[0]!.connect();
    stop();
    expect(FakeWebSocket.opened[0]!.readyState).toBe(FakeWebSocket.CLOSED);

    const pending = watchedAccount(['Draft']);
    FakeWebSocket.opened[1]!.close();
    pending.stop();

    const { runtime } = watchedAccount(['Draft']);
    FakeWebSocket.opened[2]!.connect();
    runtime.dispose();
    expect(FakeWebSocket.opened[2]!.readyState).toBe(FakeWebSocket.CLOSED);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeWebSocket.opened).toHaveLength(3);
  });

  it('closes a stream stopped while connecting once it connects', async () => {
    vi.useFakeTimers();
    const { stop } = watchedAccount(['Draft']);
    stop();
    expect(FakeWebSocket.opened[0]!.readyState).toBe(FakeWebSocket.CONNECTING);

    FakeWebSocket.opened[0]!.connect();
    expect(FakeWebSocket.opened[0]!.readyState).toBe(FakeWebSocket.CLOSED);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeWebSocket.opened).toHaveLength(1);
  });
});
