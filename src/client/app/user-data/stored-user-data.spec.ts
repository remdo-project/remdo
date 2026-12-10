import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUserDataRuntime, getUserDataRuntime, NOTES_QUERY_KEY, resetUserDataRuntime } from './stored-user-data';
import type { UserDataRuntime } from './stored-user-data';

const ACCOUNT_NOTES = [...NOTES_QUERY_KEY, 'me'];

const runtimes: UserDataRuntime[] = [];
function account(userId = 'alice') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const runtime = createUserDataRuntime(userId, client);
  runtimes.push(runtime);
  return runtime;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((release) => { resolve = release; });
  return { promise, resolve };
}

afterEach(() => {
  for (const runtime of runtimes.splice(0)) {
    runtime.dispose();
  }
  resetUserDataRuntime();
  vi.unstubAllGlobals();
});

describe('account runtime', () => {
  it('retires the previous account immediately when the authenticated boundary changes identity', () => {
    const alice = getUserDataRuntime('alice');
    alice.client.setQueryData(ACCOUNT_NOTES, 'private');
    const bob = getUserDataRuntime('bob');
    expect(alice.lifetime.aborted).toBe(true);
    expect(alice.client.getQueryData(ACCOUNT_NOTES)).toBeUndefined();
    expect(bob.client).not.toBe(alice.client);
    expect(bob.client.getQueryData(ACCOUNT_NOTES)).toBeUndefined();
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
  /** Observes the account's notes, as Home does; the nth read answers `read(n)`. */
  function observeNotes(runtime: UserDataRuntime, read: (reads: number) => string | Promise<string>) {
    let reads = 0;
    runtimeCleanup.push(new QueryObserver(runtime.client, {
      queryKey: ACCOUNT_NOTES,
      queryFn: () => read(++reads),
    }).subscribe(() => {}));
    return { text: () => runtime.client.getQueryData(ACCOUNT_NOTES), reads: () => reads };
  }

  function watchedAccount(texts: string[]) {
    const runtime = account();
    const notes = observeNotes(runtime, (reads) => texts[Math.min(reads, texts.length) - 1]!);
    const stop = runtime.watchDocumentList();
    return { runtime, stop, ...notes };
  }

  beforeEach(() => {
    FakeWebSocket.opened = [];
    vi.stubGlobal('WebSocket', FakeWebSocket);
  });
  afterEach(() => {
    for (const cleanup of runtimeCleanup.splice(0)) cleanup();
    vi.useRealTimers();
  });

  it("rereads the account's notes when another source reports a change", async () => {
    const { text } = watchedAccount(['Draft', 'Renamed elsewhere']);
    await vi.waitFor(() => expect(text()).toBe('Draft'));
    expect(FakeWebSocket.opened.map((socket) => socket.url.href))
      .toEqual([`ws://${location.host}/collaboration?document-list`]);

    FakeWebSocket.opened[0]!.send('changed');
    await vi.waitFor(() => expect(text()).toBe('Renamed elsewhere'));
  });

  it('rereads once for a burst of notices', async () => {
    const { text, reads } = watchedAccount(['Draft', 'Changed', 'Changed again']);
    await vi.waitFor(() => expect(text()).toBe('Draft'));
    const before = reads();
    vi.useFakeTimers();

    for (let notice = 0; notice < 3; notice += 1) FakeWebSocket.opened[0]!.send('changed');
    await vi.advanceTimersByTimeAsync(1000);

    await vi.waitFor(() => expect(text()).toBe('Changed'));
    expect(reads()).toBe(before + 1);
  });

  it('lets a reread land while notices keep arriving, then rereads once more', async () => {
    const runtime = account();
    const held = deferred<string>();
    const { text, reads } = observeNotes(runtime, (read) => {
      if (read === 2) return held.promise;
      return read === 1 ? 'Draft' : 'Latest';
    });
    runtime.watchDocumentList();
    await vi.waitFor(() => expect(text()).toBe('Draft'));

    FakeWebSocket.opened[0]!.send('changed');
    await vi.waitFor(() => expect(reads()).toBe(2));
    FakeWebSocket.opened[0]!.send('changed');
    FakeWebSocket.opened[0]!.send('changed');
    held.resolve('Landed');

    await vi.waitFor(() => expect(text()).toBe('Latest'));
    expect(reads()).toBe(3);
  });

  it('rereads notes when the stream connects, covering changes missed while disconnected', async () => {
    const { text } = watchedAccount(['Draft', 'Renamed while offline']);
    await vi.waitFor(() => expect(text()).toBe('Draft'));

    FakeWebSocket.opened[0]!.connect();
    await vi.waitFor(() => expect(text()).toBe('Renamed while offline'));
  });

  it('rereads a read already in flight when the stream connects', async () => {
    const runtime = account();
    const staleRead = deferred<string>();
    const { text, reads } = observeNotes(runtime, (read) => read === 1 ? staleRead.promise : 'Renamed while disconnected');
    runtime.watchDocumentList();
    await vi.waitFor(() => expect(reads()).toBe(1));

    FakeWebSocket.opened[0]!.connect();
    staleRead.resolve('Draft');
    await vi.waitFor(() => expect(text()).toBe('Renamed while disconnected'));
  });

  it('treats a keepalive as liveness rather than a change', async () => {
    const { text, reads } = watchedAccount(['Draft', 'Renamed elsewhere']);
    await vi.waitFor(() => expect(text()).toBe('Draft'));
    vi.useFakeTimers();
    FakeWebSocket.opened[0]!.send('keepalive');
    await vi.advanceTimersByTimeAsync(1000);
    expect(reads()).toBe(1);
    expect(text()).toBe('Draft');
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
