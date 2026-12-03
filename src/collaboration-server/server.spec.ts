import { Buffer } from 'node:buffer';
import { createServer, request as httpRequest } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { connect as connectSocket } from 'node:net';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createCollaborationServer, INTERNAL_SECRET_HEADER } from './server';
import { DOCUMENT_LIST_KEEPALIVE, DOCUMENT_LIST_KEEPALIVE_INTERVAL_MS, DOCUMENT_LIST_PATH } from '#platform/net/document-list-socket';
import { requestPersistence } from '../collaboration/persistence-barrier';
import { asCollaborationProviderEvents, createProviderFactory, waitForSync } from '../collaboration/runtime';
import { withHeadlessOpenDocument } from '../headless/open-document';
import { CollabSession } from '../collaboration/session';
import * as origins from '#platform/net/origins';
import { config } from '#config';
import { createDeferred } from '../../tests/unit/_support/deferred';

const secret = config.env.COLLAB_INTERNAL_SECRET;
let authorizeStatus: number;
let sessionStatus: number | 'reset';
let authorizeHeaders: Array<Record<string, string | string[] | undefined>>;
let loadStatus: number | 'dropped';
let holdLoad: Promise<void> | undefined;
let releaseLoad: (() => void) | undefined;
let storeStatus: number;
let failedDocument: string | undefined;
let deletedDocument: string | undefined;
let savedDocuments: Map<string, Uint8Array>;
let loaded: number;
let authorizations: number;
let sessionHeaders: Array<Record<string, string | string[] | undefined>>;
let holdSession: Promise<void> | undefined;
const runtimeCleanup: Array<() => void> = [];
let stores: Uint8Array[];
let persisted: Uint8Array;
let holdStore: Promise<void> | undefined;
let releaseStore: (() => void) | undefined;
let workspaceSaves: Array<string | null>;
let workspaceAuthors: Array<string | null>;
let workspaceReplies: Array<{ status: number; body: unknown } | 'dropped'>;
let workspaceLoads: Array<{ status: number; body: unknown }>;
let workspaceLoadCount: number;
let holdWorkspaceLoad: Promise<void> | undefined;
let origin: string;
const clients: HocuspocusProvider[] = [];
let runtime: ReturnType<typeof createCollaborationServer>;
const backend = createServer((request, response) => {
  void (async () => {
    expect(request.headers.host).toBe('remdo.test');

    expect(request.headers[INTERNAL_SECRET_HEADER.toLowerCase()]).toBe(secret);
    if (request.url === '/internal/collaboration/session') {
      sessionHeaders.push(request.headers);
      await holdSession;
      if (sessionStatus === 'reset') {
        request.socket.destroy();
        return;
      }
      if (sessionStatus !== 200) {
        response.writeHead(sessionStatus).end();
        return;
      }
      const userId = /user=(\w+)/u.exec(request.headers.cookie ?? '')?.[1];
      if (userId) response.writeHead(200).end(JSON.stringify({ userId }));
      else response.writeHead(403).end();
      return;
    }
    const name = request.url!.split('/')[4]!;
    if (name === deletedDocument) {
      response.writeHead(404).end();
      return;
    }
    if (request.url!.startsWith('/internal/collaboration/workspaces/')) {
      await answerWorkspace(request, response);
      return;
    }
    if (request.url?.endsWith('/authorize')) {
      authorizations++;
      authorizeHeaders.push(request.headers);
      response.writeHead(authorizeStatus).end('{}');
    } else if (request.method === 'GET') {
      loaded++;
      await holdLoad;
      if (loadStatus === 'dropped') request.socket.destroy();
      else response.writeHead(loadStatus).end(persisted);
    } else {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const state = new Uint8Array(Buffer.concat(chunks));
      stores.push(state);
      await holdStore;
      const status = name === failedDocument ? 503 : storeStatus;
      if (status === 204) { persisted = state; savedDocuments.set(name, state); }
      response.writeHead(status).end();
    }
  })();
});

async function answerWorkspace(request: IncomingMessage, response: ServerResponse) {
  if (request.url!.endsWith('/authorize')) {
    const userId = /user=(\w+)/u.exec(request.headers.cookie ?? '')?.[1];
    response.writeHead(200).end(JSON.stringify(userId ? { userId } : {}));
    return;
  }
  if (request.method === 'GET') {
    workspaceLoadCount++;
    await holdWorkspaceLoad;
    const load = workspaceLoads.shift() ?? { status: 200, body: { version: 'v1', state: null } };
    response.writeHead(load.status).end(JSON.stringify(load.body));
    return;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  const { version, author } = JSON.parse(Buffer.concat(chunks).toString()) as { version: string | null; author: string | null };
  workspaceSaves.push(version);
  workspaceAuthors.push(author);
  const reply = workspaceReplies.shift() ?? { status: 200, body: { version } };
  if (reply === 'dropped') request.socket.destroy();
  else response.writeHead(reply.status).end(JSON.stringify(reply.body));
}

beforeEach(async () => {
  authorizeStatus = 200;
  sessionStatus = 200;
  authorizeHeaders = [];
  loadStatus = 200;
  holdLoad = undefined;
  releaseLoad = undefined;
  storeStatus = 204;
  failedDocument = undefined;
  deletedDocument = undefined;
  savedDocuments = new Map();
  loaded = 0;
  authorizations = 0;
  sessionHeaders = [];
  holdSession = undefined;
  stores = [];
  persisted = new Uint8Array();
  holdStore = undefined;
  releaseStore = undefined;
  workspaceSaves = [];
  workspaceAuthors = [];
  workspaceReplies = [];
  workspaceLoads = [];
  workspaceLoadCount = 0;
  holdWorkspaceLoad = undefined;
  backend.listen(0, '127.0.0.1');
  await once(backend, 'listening');
  runtime = createCollaborationServer({
    port: 0,
    secret,
    apiOrigin: `http://127.0.0.1:${(backend.address() as AddressInfo).port}`,
    appOrigin: 'http://remdo.test',
  });
  await runtime.server.listen();
  origin = `http://127.0.0.1:${runtime.server.address.port}`;
});

afterEach(async () => {
  vi.useRealTimers();
  releaseLoad?.();
  releaseStore?.();
  storeStatus = 204;
  failedDocument = undefined;
  deletedDocument = undefined;
  for (const cleanup of runtimeCleanup.splice(0)) cleanup();
  for (const provider of clients.splice(0)) {
    provider.destroy();
    provider.configuration.websocketProvider.destroy();
    provider.document.destroy();
  }
  await runtime.stop();
  backend.closeAllConnections();
  await new Promise<void>((resolve, reject) => backend.close(error => error ? reject(error) : resolve()));
});

function connect(name = 'document', headers: Record<string, string> = { [INTERNAL_SECRET_HEADER]: secret }) {
  class OperatorSocket extends WebSocket {
    constructor(url: string) {
      super(url, { headers });
    }
  }
  const provider = new HocuspocusProvider({
    websocketProvider: new HocuspocusProviderWebsocket({
      url: `${origin.replace('http:', 'ws:')}/collaboration`,
      WebSocketPolyfill: OperatorSocket,
    }),
    name,
    document: new Y.Doc(),
  });
  provider.attach();
  clients.push(provider);
  return provider;
}

function persist(provider: HocuspocusProvider) {
  return requestPersistence(provider).then(() => 'persisted', () => 'failed');
}

function text(state: Uint8Array) {
  const document = new Y.Doc();
  Y.applyUpdate(document, state);
  const value = document.getText('text').toString();
  document.destroy();
  return value;
}

it('denies authorization before loading any document content', async () => {
  authorizeStatus = 403;
  const provider = connect();
  const failure = await new Promise<string>(resolve => {
    provider.on('authenticationFailed', ({ reason }: { reason: string }) => resolve(reason));
  });
  expect(failure).toBe('permission-denied');
  expect(loaded).toBe(0);
  expect(provider.synced).toBe(false);
  expectDiagnostics(['[onAuthenticate]']);
});

it('authorizes a bearer connection through Django without a browser origin', async () => {
  const provider = connect('document', { Authorization: 'bearer delegated-token' });
  await expect.poll(() => provider.synced).toBe(true);
  expect(authorizeHeaders).toHaveLength(1);
  expect(authorizeHeaders[0]!.authorization).toBe('bearer delegated-token');
  expect(authorizeHeaders[0]!.cookie).toBeUndefined();
  expect(authorizeHeaders[0]!['x-remdo-collaboration-operator']).toBeUndefined();
});

it('keeps bearer authorization when an internal connection also carries the service secret', async () => {
  const provider = connect('document', { Authorization: 'Bearer delegated-token', [INTERNAL_SECRET_HEADER]: secret });
  await expect.poll(() => provider.synced).toBe(true);
  expect(authorizeHeaders[0]!.authorization).toBe('Bearer delegated-token');
  expect(authorizeHeaders[0]!['x-remdo-collaboration-operator']).toBeUndefined();
});

it('does not fabricate an empty synchronized document after a failed load', async () => {
  loadStatus = 404;
  const provider = connect();
  await expect.poll(() => loaded).toBeGreaterThan(0);
  await expect.poll(() => runtime.server.hocuspocus.loadingDocuments.size).toBe(0);
  expect(provider.synced).toBe(false);
  expect(runtime.server.hocuspocus.documents.size).toBe(0);
  expect(stores).toHaveLength(0);
  expectDiagnostics(['[onLoadDocument]']);
});

it('rejects an unsuccessful persistence request and persists the same edits after recovery', async () => {
  const provider = connect();
  await expect.poll(() => provider.synced).toBe(true);
  provider.document.getText('text').insert(0, 'recover me');
  await expect.poll(() => provider.unsyncedChanges).toBe(0);
  storeStatus = 503;
  expect(await persist(provider)).toBe('failed');
  expect(persisted).toHaveLength(0);
  storeStatus = 204;
  expect(await persist(provider)).toBe('persisted');
  expect(text(persisted)).toBe('recover me');
  expect(runtime.server.hocuspocus.documents.has('document')).toBe(true);
});

it('retains dirty content after disconnect and retries storage after a failure', async () => {
  const provider = connect();
  await expect.poll(() => provider.synced).toBe(true);
  provider.document.getText('text').insert(0, 'offline database');
  await expect.poll(() => provider.unsyncedChanges).toBe(0);
  storeStatus = 503;
  provider.configuration.websocketProvider.disconnect();
  await expect.poll(() => stores.length).toBeGreaterThan(0);
  expect(runtime.server.hocuspocus.documents.has('document')).toBe(true);
  storeStatus = 204;
  await expect.poll(() => persisted.length, { timeout: 3000 }).toBeGreaterThan(0);
  expect(text(persisted)).toBe('offline database');
  await expect.poll(() => runtime.server.hocuspocus.documents.has('document')).toBe(false);
  expectDiagnostics(['[onStoreDocument]', 'Caught error during storeDocumentHooks. Document stays in memory to avoid data loss']);
});

it('serializes persistence requests so a deletion made during a save is committed afterwards', async () => {
  const provider = connect();
  await expect.poll(() => provider.synced).toBe(true);
  provider.document.getText('text').insert(0, 'insert then delete');
  await expect.poll(() => provider.unsyncedChanges).toBe(0);
  holdStore = new Promise(resolve => { releaseStore = resolve; });
  const first = persist(provider);
  await expect.poll(() => stores.length).toBe(1);
  provider.document.getText('text').delete(0, 18);
  await expect.poll(() => provider.unsyncedChanges).toBe(0);
  const second = persist(provider);
  releaseStore!();
  expect(await first).toBe('persisted');
  expect(await second).toBe('persisted');
  expect(text(stores[0]!)).toBe('insert then delete');
  expect(text(persisted)).toBe('');
});

it('shares one waiting save among persistence requests made during a save', async () => {
  const provider = connect();
  await expect.poll(() => provider.synced).toBe(true);
  provider.document.getText('text').insert(0, 'first');
  await expect.poll(() => provider.unsyncedChanges).toBe(0);
  holdStore = new Promise(resolve => { releaseStore = resolve; });
  const running = persist(provider);
  await expect.poll(() => stores.length).toBe(1);
  provider.document.getText('text').insert(5, ' second');
  await expect.poll(() => provider.unsyncedChanges).toBe(0);
  const waiting = Array.from({ length: 5 }, () => persist(provider));
  releaseStore!();
  expect(await Promise.all([running, ...waiting])).toEqual(Array.from({length: 6}).fill('persisted'));
  expect(stores).toHaveLength(2);
  expect(text(persisted)).toBe('first second');
});

function expectDiagnostics(messages: string[]) {
  const calls = vi.mocked(console.error).mock.calls;
  expect(new Set(calls.map(args => args[0]))).toEqual(new Set(messages));
  vi.mocked(console.error).mockClear();
}

it('attempts every document save during shutdown even when an earlier save fails', async () => {
  const bad = connect('bad');
  await expect.poll(() => bad.synced).toBe(true);
  const good = connect('good');
  await expect.poll(() => good.synced).toBe(true);
  bad.document.getText('text').insert(0, 'unavailable');
  good.document.getText('text').insert(0, 'must survive shutdown');
  await expect.poll(() => bad.unsyncedChanges + good.unsyncedChanges).toBe(0);
  failedDocument = 'bad';
  await expect(runtime.stop()).rejects.toThrow();
  expect(savedDocuments.has('good')).toBe(true);
  expect(text(savedDocuments.get('good')!)).toBe('must survive shutdown');
});

it('retires deleted documents instead of retrying missing content or claiming a commit', async () => {
  const provider = connect();
  await expect.poll(() => provider.synced).toBe(true);
  provider.document.getText('text').insert(0, 'deleted while connected');
  await expect.poll(() => provider.unsyncedChanges).toBe(0);
  deletedDocument = 'document';
  const disconnected = new Promise<void>(resolve => provider.on('close', () => resolve()));
  expect(await persist(provider)).toBe('failed');
  await disconnected;
  provider.configuration.websocketProvider.disconnect();
  await expect.poll(() => runtime.server.hocuspocus.documents.has('document')).toBe(false);
  const reconnect = connect();
  const denied = await new Promise<string>(resolve => reconnect.on('authenticationFailed', ({ reason }: { reason: string }) => resolve(reason)));
  expect(denied).toBe('permission-denied');
  expectDiagnostics(['[onAuthenticate]']);
});

it('recovers a document connection after a temporary authorization service outage', async () => {
  class OperatorSocket extends WebSocket {
    constructor(url: string) { super(url, { headers: { [INTERNAL_SECRET_HEADER]: secret } }); }
  }
  authorizeStatus = 503;
  const { provider, doc } = createProviderFactory({
    visibleOrigin: origin,
    WebSocketPolyfill: OperatorSocket as unknown as typeof globalThis.WebSocket,
  })('document', new Map());
  runtimeCleanup.push(() => { provider.destroy(); doc.destroy(); });
  void provider.connect();
  await expect.poll(() => authorizations).toBeGreaterThan(0);
  authorizeStatus = 200;
  await expect.poll(() => provider.synced, { timeout: 3000 }).toBe(true);
  expectDiagnostics(['[onAuthenticate]']);
});

it.each([503, 'dropped'] as const)('recovers a runtime connection after a temporary document load failure (%s)', async (failure) => {
  class OperatorSocket extends WebSocket {
    constructor(url: string) { super(url, { headers: { [INTERNAL_SECRET_HEADER]: secret } }); }
  }
  loadStatus = failure;
  const saved = new Y.Doc();
  saved.getText('text').insert(0, 'saved before the outage');
  persisted = Y.encodeStateAsUpdate(saved);
  saved.destroy();
  const { provider, doc } = createProviderFactory({
    visibleOrigin: origin,
    WebSocketPolyfill: OperatorSocket as unknown as typeof globalThis.WebSocket,
  })('document', new Map());
  runtimeCleanup.push(() => { provider.destroy(); doc.destroy(); });
  void provider.connect();
  const ready = waitForSync(asCollaborationProviderEvents(provider)).catch((error: Error) => error);
  await expect.poll(() => loaded).toBeGreaterThan(0);
  expect(provider.synced).toBe(false);
  expect(stores).toHaveLength(0);
  loadStatus = 200;
  const result = await ready;
  expectDiagnostics(['[onLoadDocument]']);
  expect(result).toBeUndefined();
  expect(doc.getText('text').toString()).toBe('saved before the outage');
});

it('cancels headless acquisition during repeated authorization failures without a delayed append', async () => {
  const resolveOrigin = vi.spyOn(origins, 'resolveCollabServerOrigin').mockReturnValue(origin);
  runtimeCleanup.push(() => resolveOrigin.mockRestore());
  const controller = new AbortController();
  const options = { signal: controller.signal };
  authorizeStatus = 503;
  let outcome: string | undefined;
  const opening = withHeadlessOpenDocument('document', 'Bearer delegated-token',
    (document) => document.root.content.appendChildren([{ text: 'late append' }]), options)
    .then(() => { outcome = 'appended'; }, (error: Error) => { outcome = error.message; });
  try {
    await expect.poll(() => authorizations, { timeout: 3000 }).toBeGreaterThan(1);
    // A request reaching Django does not mean the hub has reported its failure yet.
    await expect.poll(() => vi.mocked(console.error).mock.calls
      .filter(([message]) => message === '[onAuthenticate]').length).toBeGreaterThan(1);
    controller.abort(new Error('RemDo is busy; try again shortly.'));
    await expect.poll(() => outcome).toBe('RemDo is busy; try again shortly.');
  } finally {
    authorizeStatus = 200;
    const rejected = authorizations;
    await opening;
    // A rejection is logged only once its response reaches the server, which can
    // follow the cancellation; a late log would otherwise fail the next check.
    await expect.poll(() => vi.mocked(console.error).mock.calls.length, { timeout: 3000 }).toBe(rejected);
    expectDiagnostics(['[onAuthenticate]']);
  }
  const contents = await withHeadlessOpenDocument('document', 'Bearer delegated-token',
    async (document) => document.root.content.getChildren().map((note) => note.getText()), { readOnly: true });
  expect(contents).not.toContain('late append');
});

it('keeps writing after opening even when the acquisition deadline expires', async () => {
  const resolveOrigin = vi.spyOn(origins, 'resolveCollabServerOrigin').mockReturnValue(origin);
  runtimeCleanup.push(() => resolveOrigin.mockRestore());
  const controller = new AbortController();
  const opened = createDeferred();
  const resume = createDeferred();
  const write = withHeadlessOpenDocument('document', 'Bearer delegated-token', async (document) => {
    opened.resolve();
    await resume.promise;
    return document.root.content.appendChildren([{ text: 'written after opening' }]);
  }, { signal: controller.signal });
  await opened.promise;
  controller.abort(new Error('RemDo is busy; try again shortly.'));
  resume.resolve();
  await write;
  const contents = await withHeadlessOpenDocument('document', 'Bearer delegated-token',
    async (document) => document.root.content.getChildren().map((note) => note.getText()), { readOnly: true });
  expect(contents).toContain('written after opening');
});

it.each([
  {},
  { Authorization: 'Bearer delegated-token' },
  { [INTERNAL_SECRET_HEADER]: secret },
  { Authorization: 'Bearer delegated-token', [INTERNAL_SECRET_HEADER]: 'wrong-secret' },
] as Array<Record<string, string>>)('requires both internal credentials and a user bearer before dispatching editor work (%s)', async (headers) => {
  const response = await fetch(`${origin}/internal/editor`, {
    method: 'POST', headers, body: JSON.stringify({ operation: 'read', documentId: 'document' }),
  });
  expect(response.status).toBe(403);
  expect(authorizations).toBe(0);
  expect(loaded).toBe(0);
});

it.each([
  [401, 'read', {}],
  [401, 'append', { notes: [{ text: 'Note' }] }],
  [401, 'setChildListType', { noteId: 'note', listType: 'check' }],
  [403, 'read', {}],
])('preserves authorization status %s when the private editor %s opens a document', async (status, operation, args) => {
  const resolveOrigin = vi.spyOn(origins, 'resolveCollabServerOrigin').mockReturnValue(origin);
  runtimeCleanup.push(() => resolveOrigin.mockRestore());
  authorizeStatus = status;
  const response = await fetch(`${origin}/internal/editor`, {
    method: 'POST',
    headers: { Authorization: 'Bearer delegated-token', [INTERNAL_SECRET_HEADER]: secret },
    body: JSON.stringify({ operation, documentId: 'document', ...args }),
  });
  expect(await response.json()).toEqual({ error: {
    code: status === 401 ? 'UNAUTHENTICATED' : 'NOT_FOUND',
    message: status === 401
      ? 'RemDo no longer accepts this authorization. Reconnect RemDo.'
      : 'The document is not available. Check list_documents for the documents the user can access.',
    reconnect: status === 401,
  } });
  expect(loaded).toBe(0);
  expectDiagnostics(['[onAuthenticate]']);
});

it.each(['held', 'refused'] as const)('preserves the persistence barrier across the private editor when SQL is %s', async (condition) => {
  const resolveOrigin = vi.spyOn(origins, 'resolveCollabServerOrigin').mockReturnValue(origin);
  runtimeCleanup.push(() => resolveOrigin.mockRestore());
  const barrier = createDeferred();
  if (condition === 'held') {
    holdStore = barrier.promise;
    releaseStore = barrier.resolve;
  } else storeStatus = 503;
  let returned = false;
  const append = fetch(`${origin}/internal/editor`, {
    method: 'POST',
    headers: { Authorization: 'Bearer delegated-token', [INTERNAL_SECRET_HEADER]: secret },
    body: JSON.stringify({ operation: 'append', documentId: 'document', notes: [{ text: 'saved after recovery' }] }),
  }).then(async response => {
    const value = await response.json();
    returned = true;
    return value;
  });
  try {
    if (condition === 'held') {
      await expect.poll(() => stores.length).toBeGreaterThan(0);
      expect(persisted).toHaveLength(0);
      expect(returned).toBe(false);
      barrier.resolve();
      expect(await append).toEqual({ result: [expect.any(String)] });
    } else {
      expect(await append).toMatchObject({ error: { code: 'OUTCOME_UNCONFIRMED', reconnect: false } });
      expect(persisted).toHaveLength(0);
      storeStatus = 204;
      await expect.poll(() => persisted.length, { timeout: 3000 }).toBeGreaterThan(0);
    }
    const stored = new Y.Doc();
    try {
      Y.applyUpdate(stored, persisted);
      expect(stored.get('root-v2', Y.XmlElement).toString().match(/saved after recovery/gu)).toHaveLength(1);
    } finally { stored.destroy(); }
  } finally {
    barrier.resolve();
    storeStatus = 204;
    await append;
  }
});

it('finishes active and queued editor work before stopping collaboration', async () => {
  const resolveOrigin = vi.spyOn(origins, 'resolveCollabServerOrigin').mockReturnValue(origin);
  runtimeCleanup.push(() => resolveOrigin.mockRestore());
  const barrier = createDeferred();
  holdLoad = barrier.promise;
  releaseLoad = barrier.resolve;
  const append = fetch(`${origin}/internal/editor`, {
    method: 'POST',
    headers: { Authorization: 'Bearer delegated-token', [INTERNAL_SECRET_HEADER]: secret },
    body: JSON.stringify({ operation: 'append', documentId: 'document', notes: [{ text: 'finished during shutdown' }] }),
  }).then(response => response.json());
  try {
    await expect.poll(() => loaded).toBeGreaterThan(0);
    // Header acceptance happens before the second request waits for the occupied slot.
    const queued = httpRequest(`${origin}/internal/editor`, {
      method: 'POST',
      headers: { Authorization: 'Bearer delegated-token', [INTERNAL_SECRET_HEADER]: secret, Expect: '100-continue' },
    });
    const accepted = once(queued, 'continue');
    const queuedResult = new Promise<unknown>((resolve, reject) => {
      queued.on('error', reject);
      queued.on('response', response => {
        const chunks: Buffer[] = [];
        response.on('data', chunk => chunks.push(Buffer.from(chunk)));
        response.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString())));
      });
    });
    await accepted;
    queued.end(JSON.stringify({ operation: 'append', documentId: 'document', notes: [{ text: 'queued during shutdown' }] }));
    let stopped = false;
    const stopping = runtime.stop().then(() => { stopped = true; });
    expect((await fetch(`${origin}/ready`)).status).toBe(503);
    expect(stopped).toBe(false);
    for (const headers of [
      { Authorization: 'Bearer delegated-token' },
      { [INTERNAL_SECRET_HEADER]: secret },
      { Origin: 'http://remdo.test', Cookie: 'user=owner' },
    ]) {
      const socket = new WebSocket(`${origin.replace('http:', 'ws:')}/collaboration`, { headers });
      const rejected = once(socket, 'unexpected-response');
      socket.on('error', () => {});
      const [, response] = await rejected;
      expect(response.statusCode).toBe(403);
      socket.terminate();
    }
    barrier.resolve();
    expect(await append).toEqual({ result: [expect.any(String)] });
    expect(await queuedResult).toEqual({ result: [expect.any(String)] });
    await stopping;
    const stored = new Y.Doc();
    try {
      Y.applyUpdate(stored, persisted);
      expect(stored.get('root-v2', Y.XmlElement).toString()).toContain('finished during shutdown');
      expect(stored.get('root-v2', Y.XmlElement).toString()).toContain('queued during shutdown');
    } finally { stored.destroy(); }
  } finally {
    barrier.resolve();
    await append;
  }
});

it('keeps load-time normalization out of an unconfirmed write when the operation fails before changing anything', async () => {
  const resolveOrigin = vi.spyOn(origins, 'resolveCollabServerOrigin').mockReturnValue(origin);
  runtimeCleanup.push(() => resolveOrigin.mockRestore());
  const failure = new Error('Operation refused.');

  await expect(withHeadlessOpenDocument('empty-document', 'Bearer delegated-token', async () => {
    throw failure;
  })).rejects.toBe(failure);
});

it.each(['synchronization', 'callback'])('reports a post-write %s error as unconfirmed and preserves its cause', async (stage) => {
  const resolveOrigin = vi.spyOn(origins, 'resolveCollabServerOrigin').mockReturnValue(origin);
  runtimeCleanup.push(() => resolveOrigin.mockRestore());
  const original = CollabSession.prototype.awaitSynced;
  const failure = new Error('Synchronization confirmation was lost.');
  if (stage === 'synchronization') {
    const awaitSynced = vi.spyOn(CollabSession.prototype, 'awaitSynced')
      .mockImplementationOnce(original)
      .mockImplementationOnce(async function(this: CollabSession) {
        await original.call(this);
        throw failure;
      });
    runtimeCleanup.push(() => awaitSynced.mockRestore());
  }
  await expect(withHeadlessOpenDocument('document', 'Bearer delegated-token', async (document) => {
    await document.root.content.appendChildren([{ text: 'sync outcome unknown' }]);
    if (stage === 'callback') throw failure;
  }))
    .rejects.toMatchObject({ message: expect.stringContaining('Document changes are unconfirmed'), cause: failure });
  if (stage === 'synchronization') {
    const contents = await withHeadlessOpenDocument('document', 'Bearer delegated-token',
      async (document) => document.root.content.getChildren().map((note) => note.getText()), { readOnly: true });
    expect(contents).toContain('sync outcome unknown');
  }
});

it.each([true, false])('keeps failures before a write unchanged (readOnly=%s)', async (readOnly) => {
  const resolveOrigin = vi.spyOn(origins, 'resolveCollabServerOrigin').mockReturnValue(origin);
  runtimeCleanup.push(() => resolveOrigin.mockRestore());
  // Seed a normalized document so opening the writable host performs no normalization write.
  await withHeadlessOpenDocument('document', 'Bearer delegated-token', async () => {});
  const failure = new Error('The requested note is unavailable.');
  await expect(withHeadlessOpenDocument('document', 'Bearer delegated-token', async () => { throw failure; }, { readOnly }))
    .rejects.toBe(failure);
});

it.each([
  { authorize: 403, load: 200, diagnostic: '[onAuthenticate]' },
  { authorize: 200, load: 404, diagnostic: '[onLoadDocument]' },
])('keeps denied or missing documents terminal ($diagnostic)', async ({ authorize, load, diagnostic }) => {
  class OperatorSocket extends WebSocket {
    constructor(url: string) { super(url, { headers: { [INTERNAL_SECRET_HEADER]: secret } }); }
  }
  authorizeStatus = authorize;
  loadStatus = load;
  const { provider, doc } = createProviderFactory({
    visibleOrigin: origin,
    WebSocketPolyfill: OperatorSocket as unknown as typeof globalThis.WebSocket,
  })('document', new Map());
  runtimeCleanup.push(() => { provider.destroy(); doc.destroy(); });
  void provider.connect();
  await expect.poll(() => provider.status).toBe('error');
  expect(provider.synced).toBe(false);
  expect(authorizations).toBe(1);
  expectDiagnostics([diagnostic]);
});

it('backs off repeated store failures and resets the delay after recovery', async () => {
  const provider = connect();
  await expect.poll(() => provider.synced).toBe(true);
  provider.document.getText('text').insert(0, 'retry with backoff');
  await expect.poll(() => provider.unsyncedChanges).toBe(0);
  storeStatus = 503;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    expect(await persist(provider)).toBe('failed');
    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(() => expect(stores).toHaveLength(2));
    // Acquiring the same save mutex ensures the prior retry finished. This
    // explicit failed save leaves its already-scheduled retry in place.
    expect(await persist(provider)).toBe('failed');
    await vi.advanceTimersByTimeAsync(1000);
    expect(stores).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(() => expect(stores).toHaveLength(4));
    storeStatus = 204;
    expect(await persist(provider)).toBe('persisted');
    expect(text(persisted)).toBe('retry with backoff');
    storeStatus = 503;
    expect(await persist(provider)).toBe('failed');
    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(() => expect(stores).toHaveLength(7));
  } finally {
    vi.useRealTimers();
  }
});

it('unloads a workspace room whose save is refused once its clients leave', async () => {
  const provider = connect('workspace:ws');
  await expect.poll(() => provider.synced).toBe(true);
  workspaceReplies = Array.from({ length: 10 }, () => ({ status: 422, body: { code: 'TOO_LARGE' } }));
  provider.document.getText('text').insert(0, 'typed');
  await expect.poll(() => provider.unsyncedChanges).toBe(0);
  provider.destroy();

  await expect.poll(() => runtime.server.hocuspocus.documents.size).toBe(0);
});

it('tries a refused workspace save again only after another edit', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  const provider = connect('workspace:ws');
  await vi.waitFor(() => expect(provider.synced).toBe(true));
  workspaceReplies = Array.from({ length: 10 }, () => ({ status: 422, body: { code: 'TOO_LARGE' } }));
  provider.document.getText('text').insert(0, 'typed');
  expect(await persist(provider)).toBe('failed');
  await vi.advanceTimersByTimeAsync(10_000);
  const refusedSaves = workspaceSaves.length;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(workspaceSaves.length).toBe(refusedSaves);

  workspaceReplies = [];
  provider.document.getText('text').insert(0, 'more ');
  expect(await persist(provider)).toBe('persisted');
});

it('names the user whose edit a workspace room saves as its author', async () => {
  const ann = connect('workspace:ws', { cookie: 'user=ann', origin: 'http://remdo.test' });
  const bob = connect('workspace:ws', { cookie: 'user=bob', origin: 'http://remdo.test' });
  await expect.poll(() => ann.synced && bob.synced).toBe(true);

  ann.document.getText('text').insert(0, 'ann ');
  expect(await persist(ann)).toBe('persisted');
  bob.document.getText('text').insert(0, 'bob ');
  expect(await persist(bob)).toBe('persisted');

  expect(workspaceAuthors).toEqual(['ann', 'bob']);
});

function workspaceClient() {
  class OperatorSocket extends WebSocket {
    constructor(url: string) { super(url, { headers: { [INTERNAL_SECRET_HEADER]: secret } }); }
  }
  const session = new CollabSession({
    enabled: true,
    docId: 'workspace:ws',
    providerFactory: createProviderFactory({
      visibleOrigin: origin,
      WebSocketPolyfill: OperatorSocket as unknown as typeof globalThis.WebSocket,
    }),
  });
  const docs = new Map<string, Y.Doc>();
  session.attach(docs);
  const doc = docs.get('workspace:ws')!;
  const provider = session.getProvider() as unknown as HocuspocusProvider & { connect: () => Promise<void> };
  runtimeCleanup.push(() => { session.destroy(); doc.destroy(); });
  void provider.connect();
  return { session, provider, doc };
}

it('tells a workspace room\'s clients why its save was refused until a save succeeds', async () => {
  const typist = workspaceClient();
  await expect.poll(() => typist.provider.synced).toBe(true);
  expect(typist.session.snapshot().saveRefusal).toBeNull();
  workspaceReplies = Array.from({ length: 10 }, () => ({ status: 422, body: { code: 'TOO_LARGE' } }));
  typist.doc.getText('text').insert(0, 'typed');
  expect(await persist(typist.provider)).toBe('failed');
  expect(typist.session.snapshot().saveRefusal).toBe('TOO_LARGE');

  const joining = workspaceClient();
  await expect.poll(() => joining.session.snapshot().saveRefusal).toBe('TOO_LARGE');

  workspaceReplies = [];
  typist.doc.getText('text').insert(0, 'more ');
  expect(await persist(typist.provider)).toBe('persisted');
  await expect.poll(() => [typist.session.snapshot().saveRefusal, joining.session.snapshot().saveRefusal]).toEqual([null, null]);
});

it('keeps a refused save shown to a client reconnecting to its reloaded room until the room saves', async () => {
  const { session, provider, doc } = workspaceClient();
  await expect.poll(() => provider.synced).toBe(true);
  workspaceReplies = Array.from({ length: 10 }, () => ({ status: 422, body: { code: 'TOO_LARGE' } }));
  doc.getText('text').insert(0, 'typed');
  expect(await persist(provider)).toBe('failed');
  provider.disconnect();
  await expect.poll(() => runtime.server.hocuspocus.documents.size).toBe(0);

  void provider.connect();
  await expect.poll(() => provider.synced).toBe(true);
  expect(session.snapshot().saveRefusal).toBe('TOO_LARGE');
  workspaceReplies = [];
  expect(await persist(provider)).toBe('persisted');
  await expect.poll(() => session.snapshot().saveRefusal).toBeNull();
});

it('shows a refused take of a changed file until a take holds the file again', async () => {
  const { session, provider } = workspaceClient();
  await expect.poll(() => provider.synced).toBe(true);
  workspaceLoads = [{ status: 422, body: { code: 'UNREADABLE' } }];

  expect((await noticeWorkspace('ws')).status).toBe(202);
  await expect.poll(() => session.snapshot().saveRefusal).toBe('UNREADABLE');

  workspaceLoads = [{ status: 200, body: { version: 'v3', state: stateWith('fixed') } }];
  expect((await noticeWorkspace('ws')).status).toBe(202);
  await expect.poll(() => session.snapshot().saveRefusal).toBeNull();
  expect(provider.document.getText('file').toString()).toBe('fixed');
});

it('keeps a refused save shown when a take of a changed file leaves the refused edits in the room', async () => {
  const { session, provider, doc } = workspaceClient();
  await expect.poll(() => provider.synced).toBe(true);
  workspaceReplies = Array.from({ length: 2 }, () => ({ status: 422, body: { code: 'TOO_LARGE' } }));
  doc.getText('text').insert(0, 'typed');
  expect(await persist(provider)).toBe('failed');
  const refusedSaves = workspaceSaves.length;

  workspaceLoads = [{ status: 200, body: { version: 'v3', state: stateWith('changed') } }];
  expect((await noticeWorkspace('ws')).status).toBe(202);
  await expect.poll(() => workspaceSaves.length).toBe(refusedSaves + 1);
  expect(doc.getText('file').toString()).toBe('changed');
  expect(session.snapshot().saveRefusal).toBe('TOO_LARGE');
});

it('stops a client reconnecting to a workspace room whose file Django refuses to load', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  workspaceLoads = Array.from({ length: 10 }, () => ({ status: 422, body: { code: 'UNREADABLE' } }));
  const { session } = workspaceClient();

  await vi.waitFor(() => expect(session.snapshot().denial).toBe('load-refused'));
  expect(session.snapshot().connectionStatus).toBe('error');
  await vi.advanceTimersByTimeAsync(60_000);
  expect(workspaceLoadCount).toBe(1);
  expectDiagnostics(['[onLoadDocument]']);
});

it('refuses a stale save whose file Django refuses to load, trying again only after another edit', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  const { session, provider, doc } = workspaceClient();
  await vi.waitFor(() => expect(provider.synced).toBe(true));
  workspaceReplies = [{ status: 409, body: { version: 'v2' } }];
  workspaceLoads = Array.from({ length: 10 }, () => ({ status: 422, body: { code: 'UNREADABLE' } }));
  doc.getText('text').insert(0, 'typed');

  expect(await persist(provider)).toBe('failed');
  expect(session.snapshot().saveRefusal).toBe('UNREADABLE');
  const loads = workspaceLoadCount;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(workspaceLoadCount).toBe(loads);
});

it('keeps the file version a workspace room applied when the save after it fails', async () => {
  const provider = connect('workspace:ws');
  await expect.poll(() => provider.synced).toBe(true);
  provider.document.getText('text').insert(0, 'typed');
  await expect.poll(() => provider.unsyncedChanges).toBe(0);
  workspaceReplies = [{ status: 409, body: { version: 'v2', tree: { id: null, children: [] } } }, 'dropped'];
  workspaceLoads = [{ status: 200, body: { version: 'v2', state: null } }];
  expect(await persist(provider)).toBe('failed');

  expect(await persist(provider)).toBe('persisted');
  expect(workspaceSaves.slice(0, 3)).toEqual(['v1', 'v2', 'v2']);
});

function noticeWorkspace(workspace: string, headers: Record<string, string> = { [INTERNAL_SECRET_HEADER]: secret }) {
  return fetch(`${origin}/internal/workspaces/${workspace}/changed`, { method: 'POST', headers, body: '{}' });
}

function stateWith(value: string) {
  const doc = new Y.Doc();
  doc.getText('file').insert(0, value);
  return Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
}

it('merges a changed file into an open workspace room at once, keeping what its clients typed', async () => {
  const provider = connect('workspace:ws');
  await expect.poll(() => provider.synced).toBe(true);
  provider.document.getText('text').insert(0, 'typed');
  await expect.poll(() => provider.unsyncedChanges).toBe(0);
  workspaceLoads = [{ status: 200, body: { version: 'v2', state: stateWith('from file') } }];

  expect((await noticeWorkspace('ws')).status).toBe(202);

  await expect.poll(() => provider.document.getText('file').toString()).toBe('from file');
  expect(provider.document.getText('text').toString()).toBe('typed');
  expect(await persist(provider)).toBe('persisted');
  expect(workspaceSaves.at(-1)).toBe('v2');
});

it('refuses a workspace notice without the internal secret and ignores one for a closed room', async () => {
  expect((await noticeWorkspace('ws', {})).status).toBe(403);
  expect((await noticeWorkspace('ws')).status).toBe(202);
  expect(workspaceLoadCount).toBe(0);
});

it('merges a file changed while its workspace room was still loading', async () => {
  const held = createDeferred();
  holdWorkspaceLoad = held.promise;
  const provider = connect('workspace:ws');
  await expect.poll(() => workspaceLoadCount).toBe(1);
  workspaceLoads = [{ status: 200, body: { version: 'v1', state: null } }, { status: 200, body: { version: 'v2', state: stateWith('from file') } }];

  expect((await noticeWorkspace('ws')).status).toBe(202);
  holdWorkspaceLoad = undefined;
  held.resolve();

  await expect.poll(() => provider.document.getText('file').toString()).toBe('from file');
});

it('unloads a workspace room whose clients leave while it takes a changed file', async () => {
  const provider = connect('workspace:ws');
  await expect.poll(() => provider.synced).toBe(true);
  const held = createDeferred();
  holdWorkspaceLoad = held.promise;
  workspaceLoads = [{ status: 200, body: { version: 'v2', state: stateWith('from file') } }];
  expect((await noticeWorkspace('ws')).status).toBe(202);
  await expect.poll(() => workspaceLoadCount).toBe(2);

  provider.destroy();
  await expect.poll(() => runtime.server.hocuspocus.getConnectionsCount()).toBe(0);
  held.resolve();

  await expect.poll(() => runtime.server.hocuspocus.documents.size).toBe(0);
});

it('closes a workspace room deleted while its stale save takes the file', async () => {
  const provider = connect('workspace:ws');
  await expect.poll(() => provider.synced).toBe(true);
  provider.document.getText('text').insert(0, 'typed');
  await expect.poll(() => provider.unsyncedChanges).toBe(0);
  workspaceReplies = [{ status: 409, body: { version: 'v2' } }];
  workspaceLoads = [{ status: 404, body: {} }];
  const disconnected = new Promise<void>(resolve => provider.on('close', () => resolve()));

  expect(await persist(provider)).toBe('failed');
  await disconnected;
  provider.configuration.websocketProvider.disconnect();
  await expect.poll(() => runtime.server.hocuspocus.documents.size).toBe(0);
});

it('retries a failed take, so idle clients see the file', async () => {
  const provider = connect('workspace:ws');
  await expect.poll(() => provider.synced).toBe(true);
  workspaceLoads = [{ status: 503, body: {} }, { status: 200, body: { version: 'v2', state: stateWith('from file') } }];
  workspaceReplies = [{ status: 409, body: { version: 'v2' } }];

  expect((await noticeWorkspace('ws')).status).toBe(202);

  await expect.poll(() => provider.document.getText('file').toString(), { timeout: 5000 }).toBe('from file');
});

it('closes a workspace room a notice finds deleted', async () => {
  const provider = connect('workspace:ws');
  await expect.poll(() => provider.synced).toBe(true);
  workspaceLoads = [{ status: 404, body: {} }];
  const disconnected = new Promise<void>(resolve => provider.on('close', () => resolve()));

  expect((await noticeWorkspace('ws')).status).toBe(202);

  await disconnected;
});

it('takes a file whose notice it failed to take when its next save is stale', async () => {
  const provider = connect('workspace:ws');
  await expect.poll(() => provider.synced).toBe(true);
  workspaceLoads = [{ status: 503, body: {} }, { status: 200, body: { version: 'v2', state: stateWith('from file') } }];
  expect((await noticeWorkspace('ws')).status).toBe(202);
  await expect.poll(() => workspaceLoadCount).toBe(2);

  workspaceReplies = [{ status: 409, body: { version: 'v2' } }];
  provider.document.getText('text').insert(0, 'typed');
  expect(await persist(provider)).toBe('persisted');

  expect(provider.document.getText('file').toString()).toBe('from file');
  expect(workspaceSaves.at(-1)).toBe('v2');
});

function openDocumentListSocket(headers: Record<string, string>) {
  const socket = new WebSocket(`${origin.replace('http:', 'ws:')}${DOCUMENT_LIST_PATH}`, { headers });
  return new Promise<{ socket: WebSocket; status: number }>((resolve) => {
    socket.once('open', () => resolve({ socket, status: 101 }));
    socket.once('unexpected-response', (_request, response) => {
      response.resume();
      resolve({ socket, status: response.statusCode! });
    });
  });
}

async function notifyDocumentListChanged(userIds: string[], headers = { [INTERNAL_SECRET_HEADER]: secret }) {
  const response = await fetch(`${origin}/internal/document-list-changed`, {
    method: 'POST', headers, body: JSON.stringify({ userIds }),
  });
  return response.status;
}

it('warns once when a room\'s state holds more than 5000 client IDs', async () => {
  const provider = connect('workspace:ws');
  await expect.poll(() => provider.synced).toBe(true);
  const clients = Array.from({ length: 5001 }, (_, index) => {
    const doc = new Y.Doc();
    doc.clientID = index + 1;
    doc.getText('text').insert(0, 'x');
    return Y.encodeStateAsUpdate(doc);
  });
  Y.applyUpdate(provider.document, Y.mergeUpdates(clients));
  expect(await persist(provider)).toBe('persisted');
  provider.document.getText('text').insert(0, 'more');
  expect(await persist(provider)).toBe('persisted');

  expect(vi.mocked(console.warn).mock.calls).toEqual([['collaboration.many-client-ids', 'workspace:ws', 5001]]);
  vi.mocked(console.warn).mockClear();
});

it('relays a document-list notice only to the notified account\'s signed-in sockets', async () => {
  const alice = await openDocumentListSocket({ Cookie: 'user=alice', Origin: 'http://remdo.test' });
  const bob = await openDocumentListSocket({ Cookie: 'user=bob', Origin: 'http://remdo.test' });
  expect([alice.status, bob.status]).toEqual([101, 101]);
  expect(sessionHeaders.map(({ cookie, origin }) => [cookie, origin]))
    .toEqual([['user=alice', 'http://remdo.test'], ['user=bob', 'http://remdo.test']]);
  const bobMessages: string[] = [];
  bob.socket.on('message', (data: Buffer) => bobMessages.push(data.toString()));

  const aliceMessage = once(alice.socket, 'message');
  expect(await notifyDocumentListChanged(['alice'])).toBe(204);
  expect(String((await aliceMessage)[0])).toBe('changed');
  expect(bobMessages).toEqual([]);

  const closed = Promise.all([once(alice.socket, 'close'), once(bob.socket, 'close')]);
  await runtime.stop();
  await closed;
});

it('rejects a document-list socket without a session and a notice without the internal secret', async () => {
  const { status } = await openDocumentListSocket({ Origin: 'http://remdo.test' });
  expect(status).toBe(403);
  expect(await notifyDocumentListChanged(['alice'], { [INTERNAL_SECRET_HEADER]: 'wrong' })).toBe(403);
});

it.each([
  [500, 'collaboration.document-list-session-failed'],
  ['reset', 'collaboration.document-list-session-unreachable'],
] as const)('reports why a document-list socket is refused when the session check ends with %s', async (outcome, diagnostic) => {
  sessionStatus = outcome;
  const { status } = await openDocumentListSocket({ Cookie: 'user=alice', Origin: 'http://remdo.test' });
  expect(status).toBe(503);
  expectDiagnostics([diagnostic]);
});

const documentListUpgrade = `GET ${DOCUMENT_LIST_PATH} HTTP/1.1\r\nHost: remdo.test\r\nConnection: Upgrade\r\n`
  + 'Upgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n'
  + 'Cookie: user=alice\r\nOrigin: http://remdo.test\r\n\r\n';

it('keeps serving after a client resets its document-list socket during the session check', async () => {
  let releaseSession!: () => void;
  holdSession = new Promise((resolve) => { releaseSession = resolve; });
  const client = connectSocket(runtime.server.address.port, '127.0.0.1');
  await once(client, 'connect');
  client.write(documentListUpgrade);
  await vi.waitFor(() => expect(sessionHeaders).toHaveLength(1));
  client.resetAndDestroy();
  releaseSession();

  expect((await fetch(`${origin}/ready`)).status).toBe(200);
  expect(await notifyDocumentListChanged(['alice'])).toBe(204);
});

it('keeps serving after a signed-in client sends a malformed document-list frame', async () => {
  const client = connectSocket(runtime.server.address.port, '127.0.0.1');
  await once(client, 'connect');
  client.write(documentListUpgrade);
  expect(String((await once(client, 'data'))[0])).toMatch(/^HTTP\/1\.1 101 /u);
  const closed = once(client, 'close');
  // An unmasked client frame violates the protocol.
  client.write(Buffer.from([0x81, 0x00]));
  await closed;

  expect((await fetch(`${origin}/ready`)).status).toBe(200);
  expect(await notifyDocumentListChanged(['alice'])).toBe(204);
});

it('sends document-list keepalives to connected sockets', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    const keepalive = createCollaborationServer({
      port: 0,
      secret,
      apiOrigin: `http://127.0.0.1:${(backend.address() as AddressInfo).port}`,
      appOrigin: 'http://remdo.test',
    });
    await keepalive.server.listen();
    try {
      const socket = new WebSocket(`ws://127.0.0.1:${keepalive.server.address.port}${DOCUMENT_LIST_PATH}`, {
        headers: { Cookie: 'user=alice', Origin: 'http://remdo.test' },
      });
      await once(socket, 'open');
      const message = once(socket, 'message');
      vi.advanceTimersByTime(DOCUMENT_LIST_KEEPALIVE_INTERVAL_MS);
      expect(String((await message)[0])).toBe(DOCUMENT_LIST_KEEPALIVE);
    } finally {
      await keepalive.stop();
    }
  } finally {
    vi.useRealTimers();
  }
});
