import { Buffer } from 'node:buffer';
import { createServer } from 'node:http';
import { connect as connectSocket } from 'node:net';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createCollaborationServer, INTERNAL_SECRET_HEADER } from './server';
import { DOCUMENT_LIST_KEEPALIVE, DOCUMENT_LIST_KEEPALIVE_INTERVAL_MS, DOCUMENT_LIST_PATH } from '#platform/net/document-list-socket';
import { decodePersistenceMessage, encodePersistenceMessage } from '#platform/net/persistence-barrier';
import { LINK_KEY_HEADER } from '#platform/net/notebook-room';
import { requestPersistence } from '../collaboration/persistence-barrier';
import { asCollaborationProviderEvents, createProviderFactory, waitForSync } from '../collaboration/runtime';
import { CollabSession } from '../collaboration/session';
import { config } from '#config';
import { createDeferred } from '../../tests/unit/_support/deferred';
import { reportHandledError } from '#platform/server-error-reporting';

vi.mock('#platform/server-error-reporting', () => ({ reportHandledError: vi.fn() }));

const secret = config.env.COLLAB_INTERNAL_SECRET;
let authorizeStatus: number;
let sessionStatus: number | 'reset';
let storeStatus: number;
let failedDocument: string | undefined;
let refusedDocument: string | undefined;
let deletedDocument: string | undefined;
let savedDocuments: Map<string, Uint8Array>;
let authorizations: number;
let viewers: Set<string>;
let linkKey: string | undefined;
let holdAuthorize: Promise<void> | undefined;
let sessionHeaders: Array<Record<string, string | string[] | undefined>>;
let holdSession: Promise<void> | undefined;
const runtimeCleanup: Array<() => void> = [];
let stores: Uint8Array[];
let persisted: Uint8Array;
let holdStore: Promise<void> | undefined;
let releaseStore: (() => void) | undefined;
let notebookSaves: Array<string | null>;
let notebookAuthors: Array<string | null>;
let notebookReplies: Array<{ status: number; body: unknown } | 'dropped'>;
let notebookLoads: Array<{ status: number; body: unknown } | 'dropped'>;
let notebookLoadCount: number;
let holdNotebookLoad: Promise<void> | undefined;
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
    const notebook = request.url!.split('/')[4]!;
    if (notebook === deletedDocument) {
      response.writeHead(404).end();
      return;
    }
    if (request.url!.endsWith('/authorize')) {
      authorizations++;
      const userId = /user=(\w+)/u.exec(request.headers.cookie ?? '')?.[1];
      const viaLink = !userId && linkKey !== undefined && request.headers[LINK_KEY_HEADER.toLowerCase()] === linkKey;
      const body = JSON.stringify(userId ? { userId, canEdit: !viewers.has(userId) } : viaLink ? { canEdit: false, viaLink } : {});
      await holdAuthorize;
      response.writeHead(userId || viaLink ? authorizeStatus : 403).end(body);
      return;
    }
    if (request.method === 'GET') {
      notebookLoadCount++;
      await holdNotebookLoad;
      const load = notebookLoads.shift() ?? { status: 200, body: { version: 'v1', state: null } };
      if (load === 'dropped') request.socket.destroy();
      else response.writeHead(load.status).end(JSON.stringify(load.body));
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const { state: encoded, version, author } = JSON.parse(Buffer.concat(chunks).toString()) as { state: string; version: string | null; author: string | null };
    const state = new Uint8Array(Buffer.from(encoded, 'base64'));
    stores.push(state);
    notebookSaves.push(version);
    notebookAuthors.push(author);
    await holdStore;
    const reply = notebookReplies.shift() ?? (notebook === refusedDocument
      ? { status: 422, body: { code: 'TOO_LARGE' } }
      : { status: notebook === failedDocument ? 503 : storeStatus, body: { version } });
    if (reply === 'dropped') {
      request.socket.destroy();
      return;
    }
    if (reply.status === 200) { persisted = state; savedDocuments.set(notebook, state); }
    response.writeHead(reply.status).end(JSON.stringify(reply.body));
  })();
});

beforeEach(async () => {
  authorizeStatus = 200;
  sessionStatus = 200;
  storeStatus = 200;
  failedDocument = undefined;
  refusedDocument = undefined;
  deletedDocument = undefined;
  savedDocuments = new Map();
  authorizations = 0;
  viewers = new Set();
  linkKey = undefined;
  holdAuthorize = undefined;
  sessionHeaders = [];
  holdSession = undefined;
  stores = [];
  persisted = new Uint8Array();
  holdStore = undefined;
  releaseStore = undefined;
  notebookSaves = [];
  notebookAuthors = [];
  notebookReplies = [];
  notebookLoads = [];
  notebookLoadCount = 0;
  holdNotebookLoad = undefined;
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
  releaseStore?.();
  storeStatus = 200;
  failedDocument = undefined;
  refusedDocument = undefined;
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

const signedIn = { cookie: 'user=owner', origin: 'http://remdo.test' };

function socketWith(headers: Record<string, string>) {
  return class extends WebSocket {
    constructor(url: string) { super(url, { headers }); }
  };
}

const SignedInSocket = socketWith(signedIn);

function connect(name = 'notebook:document', headers: Record<string, string> = signedIn, token: string | null = null) {
  const provider = new HocuspocusProvider({
    websocketProvider: new HocuspocusProviderWebsocket({
      url: `${origin.replace('http:', 'ws:')}/collaboration`,
      WebSocketPolyfill: socketWith(headers),
    }),
    name,
    document: new Y.Doc(),
    token,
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
  expect(await refusal(provider)).toBe('permission-denied');
  expect(notebookLoadCount).toBe(0);
  expect(provider.synced).toBe(false);
  expectDiagnostics(['[onAuthenticate]']);
});

it('denies a room that names no notebook without asking Django', async () => {
  const provider = connect('document');
  expect(await refusal(provider)).toBe('permission-denied');
  expect(authorizations).toBe(0);
  expectDiagnostics(['[onAuthenticate]']);
});

it('refuses a connection carrying the internal secret without a browser origin', async () => {
  const socket = new WebSocket(`${origin.replace('http:', 'ws:')}/collaboration`, { headers: { [INTERNAL_SECRET_HEADER]: secret } });
  const rejected = once(socket, 'unexpected-response');
  socket.on('error', () => {});
  const [, response] = await rejected;
  expect(response.statusCode).toBe(403);
  socket.terminate();
});

it('does not fabricate an empty synchronized document after a failed load', async () => {
  notebookLoads = [{ status: 404, body: {} }];
  const provider = connect();
  await expect.poll(() => notebookLoadCount).toBeGreaterThan(0);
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
  storeStatus = 200;
  expect(await persist(provider)).toBe('persisted');
  expect(text(persisted)).toBe('recover me');
  expect(runtime.server.hocuspocus.documents.has('notebook:document')).toBe(true);
});

it('retains dirty content after disconnect and retries storage after a failure', async () => {
  const provider = connect();
  await expect.poll(() => provider.synced).toBe(true);
  provider.document.getText('text').insert(0, 'offline database');
  await expect.poll(() => provider.unsyncedChanges).toBe(0);
  storeStatus = 503;
  provider.configuration.websocketProvider.disconnect();
  await expect.poll(() => stores.length).toBeGreaterThan(0);
  expect(runtime.server.hocuspocus.documents.has('notebook:document')).toBe(true);
  storeStatus = 200;
  await expect.poll(() => persisted.length, { timeout: 3000 }).toBeGreaterThan(0);
  expect(text(persisted)).toBe('offline database');
  await expect.poll(() => runtime.server.hocuspocus.documents.has('notebook:document')).toBe(false);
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

it('confirms a replayed edit only after the save that contains it', async () => {
  const provider = connect();
  const confirmed: string[] = [];
  provider.on('stateless', ({ payload }: { payload: string }) => {
    const message = decodePersistenceMessage(payload);
    if (message?.type === 'save-refused' && !message.initial && message.code === null) confirmed.push(text(persisted));
  });
  await expect.poll(() => provider.synced).toBe(true);
  provider.document.getText('text').insert(0, 'old');
  await expect.poll(() => provider.unsyncedChanges).toBe(0);
  holdStore = new Promise(resolve => { releaseStore = resolve; });
  const first = persist(provider);
  await expect.poll(() => stores.length).toBe(1);
  provider.document.getText('text').insert(3, ' and replayed');
  await expect.poll(() => provider.unsyncedChanges).toBe(0);
  provider.sendStateless(encodePersistenceMessage({ type: 'confirm-save' }));
  releaseStore!();
  expect(await first).toBe('persisted');
  expect(await persist(provider)).toBe('persisted');
  await expect.poll(() => confirmed).toEqual(['old and replayed']);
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

async function editBadAndGoodRooms() {
  const bad = connect('notebook:bad');
  const good = connect('notebook:good');
  await expect.poll(() => bad.synced && good.synced).toBe(true);
  bad.document.getText('text').insert(0, 'unsaved');
  good.document.getText('text').insert(0, 'must survive shutdown');
  await expect.poll(() => bad.unsyncedChanges + good.unsyncedChanges).toBe(0);
}

it('attempts every document save during shutdown even when an earlier save fails', async () => {
  await editBadAndGoodRooms();
  failedDocument = 'bad';
  await expect(runtime.stop()).rejects.toThrow();
  expect(text(savedDocuments.get('good')!)).toBe('must survive shutdown');
});

it.each([
  ['its file refused', () => { refusedDocument = 'bad'; }],
  ['its notebook was deleted', () => { deletedDocument = 'bad'; }],
])('stops cleanly with a room whose save ended because %s still open', async (_, endSave) => {
  await editBadAndGoodRooms();
  // Once the debounced saves land, every later save is shutdown's.
  await expect.poll(() => savedDocuments.has('bad') && savedDocuments.has('good'), { timeout: 10_000 }).toBe(true);
  endSave();
  savedDocuments.clear();
  await runtime.stop();
  expect(savedDocuments.has('bad')).toBe(false);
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
  await expect.poll(() => runtime.server.hocuspocus.documents.has('notebook:document')).toBe(false);
  const reconnect = connect();
  expect(await refusal(reconnect)).toBe('permission-denied');
  expectDiagnostics(['[onAuthenticate]']);
});

it('recovers a document connection after a temporary authorization service outage', async () => {
  authorizeStatus = 503;
  const { provider, doc } = createProviderFactory({
    visibleOrigin: origin,
    WebSocketPolyfill: SignedInSocket as unknown as typeof globalThis.WebSocket,
  })('notebook:document', new Map());
  runtimeCleanup.push(() => { provider.destroy(); doc.destroy(); });
  void provider.connect();
  await expect.poll(() => authorizations).toBeGreaterThan(0);
  authorizeStatus = 200;
  await expect.poll(() => provider.synced, { timeout: 3000 }).toBe(true);
  expectDiagnostics(['[onAuthenticate]']);
});

it.each([503, 'dropped'] as const)('recovers a runtime connection after a temporary document load failure (%s)', async (failure) => {
  notebookLoads = Array.from({ length: 10 }, () => failure === 'dropped' ? failure : { status: failure, body: {} });
  const { provider, doc } = createProviderFactory({
    visibleOrigin: origin,
    WebSocketPolyfill: SignedInSocket as unknown as typeof globalThis.WebSocket,
  })('notebook:document', new Map());
  runtimeCleanup.push(() => { provider.destroy(); doc.destroy(); });
  void provider.connect();
  const ready = waitForSync(asCollaborationProviderEvents(provider)).catch((error: Error) => error);
  await expect.poll(() => notebookLoadCount).toBeGreaterThan(0);
  expect(provider.synced).toBe(false);
  expect(stores).toHaveLength(0);
  notebookLoads = [{ status: 200, body: { version: 'v1', state: stateWith('saved before the outage') } }];
  const result = await ready;
  expectDiagnostics(['[onLoadDocument]']);
  expect(result).toBeUndefined();
  expect(doc.getText('file').toString()).toBe('saved before the outage');
});

it('refuses new connections once it starts stopping, while a save still runs', async () => {
  const provider = connect();
  await expect.poll(() => provider.synced).toBe(true);
  const barrier = createDeferred();
  holdStore = barrier.promise;
  releaseStore = barrier.resolve;
  provider.document.getText('text').insert(0, 'saved during shutdown');
  const persisting = persist(provider);
  await expect.poll(() => stores.length).toBeGreaterThan(0);
  let stopped = false;
  const stopping = runtime.stop().then(() => { stopped = true; });
  try {
    expect((await fetch(`${origin}/ready`)).status).toBe(503);
    const socket = new WebSocket(`${origin.replace('http:', 'ws:')}/collaboration`, { headers: signedIn });
    const rejected = once(socket, 'unexpected-response');
    socket.on('error', () => {});
    const [, response] = await rejected;
    expect(response.statusCode).toBe(403);
    socket.terminate();
    expect(stopped).toBe(false);
  } finally {
    barrier.resolve();
    await stopping;
  }
  expect(await persisting).toBe('persisted');
  expect(text(persisted)).toBe('saved during shutdown');
});

it.each([
  { authorize: 403, load: 200, diagnostic: '[onAuthenticate]' },
  { authorize: 200, load: 404, diagnostic: '[onLoadDocument]' },
])('keeps denied or missing documents terminal ($diagnostic)', async ({ authorize, load, diagnostic }) => {
  authorizeStatus = authorize;
  notebookLoads = [{ status: load, body: {} }];
  const { provider, doc } = createProviderFactory({
    visibleOrigin: origin,
    WebSocketPolyfill: SignedInSocket as unknown as typeof globalThis.WebSocket,
  })('notebook:document', new Map());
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
    storeStatus = 200;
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

it('unloads a notebook room whose save is refused once its clients leave', async () => {
  const provider = connect('notebook:ws');
  await expect.poll(() => provider.synced).toBe(true);
  notebookReplies = Array.from({ length: 10 }, () => ({ status: 422, body: { code: 'TOO_LARGE' } }));
  provider.document.getText('text').insert(0, 'typed');
  await expect.poll(() => provider.unsyncedChanges).toBe(0);
  provider.destroy();

  await expect.poll(() => runtime.server.hocuspocus.documents.size).toBe(0);
});

it('tries a refused notebook save again only after another edit', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  const provider = connect('notebook:ws');
  await vi.waitFor(() => expect(provider.synced).toBe(true));
  notebookReplies = Array.from({ length: 10 }, () => ({ status: 422, body: { code: 'TOO_LARGE' } }));
  provider.document.getText('text').insert(0, 'typed');
  expect(await persist(provider)).toBe('failed');
  await vi.advanceTimersByTimeAsync(10_000);
  const refusedSaves = notebookSaves.length;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(notebookSaves.length).toBe(refusedSaves);

  notebookReplies = [];
  provider.document.getText('text').insert(0, 'more ');
  expect(await persist(provider)).toBe('persisted');
});

it('names the user whose edit a notebook room saves as its author', async () => {
  const ann = connect('notebook:ws', { cookie: 'user=ann', origin: 'http://remdo.test' });
  const bob = connect('notebook:ws', { cookie: 'user=bob', origin: 'http://remdo.test' });
  await expect.poll(() => ann.synced && bob.synced).toBe(true);

  ann.document.getText('text').insert(0, 'ann ');
  expect(await persist(ann)).toBe('persisted');
  bob.document.getText('text').insert(0, 'bob ');
  expect(await persist(bob)).toBe('persisted');

  expect(notebookAuthors).toEqual(['ann', 'bob']);
});

function notebookClient() {
  const session = new CollabSession({
    enabled: true,
    docId: 'ws',
    room: 'notebook:ws',
    providerFactory: createProviderFactory({
      visibleOrigin: origin,
      WebSocketPolyfill: SignedInSocket as unknown as typeof globalThis.WebSocket,
    }),
  });
  const docs = new Map<string, Y.Doc>();
  session.attach(docs);
  const doc = docs.get('notebook:ws')!;
  const provider = session.getProvider() as unknown as HocuspocusProvider & { connect: () => Promise<void> };
  runtimeCleanup.push(() => { session.destroy(); doc.destroy(); });
  void provider.connect();
  return { session, provider, doc };
}

it('tells a notebook room\'s clients why its save was refused until a save succeeds', async () => {
  const typist = notebookClient();
  await expect.poll(() => typist.provider.synced).toBe(true);
  expect(typist.session.snapshot().saveRefusal).toBeNull();
  notebookReplies = Array.from({ length: 10 }, () => ({ status: 422, body: { code: 'TOO_LARGE' } }));
  typist.doc.getText('text').insert(0, 'typed');
  expect(await persist(typist.provider)).toBe('failed');
  expect(typist.session.snapshot().saveRefusal).toBe('TOO_LARGE');

  const joining = notebookClient();
  await expect.poll(() => joining.session.snapshot().saveRefusal).toBe('TOO_LARGE');

  notebookReplies = [];
  typist.doc.getText('text').insert(0, 'more ');
  expect(await persist(typist.provider)).toBe('persisted');
  await expect.poll(() => [typist.session.snapshot().saveRefusal, joining.session.snapshot().saveRefusal]).toEqual([null, null]);
});

it('keeps a refusal until a save holds the edits that arrived while it ran', async () => {
  const provider = connect();
  const cleared: string[] = [];
  provider.on('stateless', ({ payload }: { payload: string }) => {
    const message = decodePersistenceMessage(payload);
    if (message?.type === 'save-refused' && !message.initial && message.code === null) cleared.push(text(persisted));
  });
  await expect.poll(() => provider.synced).toBe(true);
  notebookReplies = [{ status: 422, body: { code: 'TOO_LARGE' } }];
  provider.document.getText('text').insert(0, 'refused');
  expect(await persist(provider)).toBe('failed');
  holdStore = new Promise(resolve => { releaseStore = resolve; });
  provider.document.getText('text').insert(0, 'smaller ');
  const running = persist(provider);
  await expect.poll(() => stores.length).toBe(2);
  provider.document.getText('text').insert(0, 'replayed ');
  await expect.poll(() => provider.unsyncedChanges).toBe(0);
  releaseStore!();
  expect(await running).toBe('persisted');
  expect(await persist(provider)).toBe('persisted');
  await expect.poll(() => cleared).toEqual(['replayed smaller refused']);
});

it('keeps a refused save shown to a client reconnecting to its reloaded room until the room saves', async () => {
  const { session, provider, doc } = notebookClient();
  await expect.poll(() => provider.synced).toBe(true);
  notebookReplies = Array.from({ length: 10 }, () => ({ status: 422, body: { code: 'TOO_LARGE' } }));
  doc.getText('text').insert(0, 'typed');
  expect(await persist(provider)).toBe('failed');
  provider.disconnect();
  await expect.poll(() => runtime.server.hocuspocus.documents.size).toBe(0);

  void provider.connect();
  await expect.poll(() => provider.synced).toBe(true);
  expect(session.snapshot().saveRefusal).toBe('TOO_LARGE');
  notebookReplies = [];
  expect(await persist(provider)).toBe('persisted');
  await expect.poll(() => session.snapshot().saveRefusal).toBeNull();
});

it('shows a refused take of a changed file until a take holds the file again', async () => {
  const { session, provider } = notebookClient();
  await expect.poll(() => provider.synced).toBe(true);
  notebookLoads = [{ status: 422, body: { code: 'UNREADABLE' } }];

  expect((await noticeNotebook('ws')).status).toBe(202);
  await expect.poll(() => session.snapshot().saveRefusal).toBe('UNREADABLE');

  notebookLoads = [{ status: 200, body: { version: 'v3', state: stateWith('fixed') } }];
  expect((await noticeNotebook('ws')).status).toBe(202);
  await expect.poll(() => session.snapshot().saveRefusal).toBeNull();
  expect(provider.document.getText('file').toString()).toBe('fixed');
});

it('keeps a refused save shown when a take of a changed file leaves the refused edits in the room', async () => {
  const { session, provider, doc } = notebookClient();
  await expect.poll(() => provider.synced).toBe(true);
  notebookReplies = Array.from({ length: 2 }, () => ({ status: 422, body: { code: 'TOO_LARGE' } }));
  doc.getText('text').insert(0, 'typed');
  expect(await persist(provider)).toBe('failed');
  const refusedSaves = notebookSaves.length;

  notebookLoads = [{ status: 200, body: { version: 'v3', state: stateWith('changed') } }];
  expect((await noticeNotebook('ws')).status).toBe(202);
  await expect.poll(() => notebookSaves.length).toBe(refusedSaves + 1);
  expect(doc.getText('file').toString()).toBe('changed');
  expect(session.snapshot().saveRefusal).toBe('TOO_LARGE');
});

it('stops a client reconnecting to a notebook room whose file Django refuses to load', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  notebookLoads = Array.from({ length: 10 }, () => ({ status: 422, body: { code: 'UNREADABLE' } }));
  const { session } = notebookClient();

  await vi.waitFor(() => expect(session.snapshot().denial).toBe('load-refused'));
  expect(session.snapshot().connectionStatus).toBe('error');
  await vi.advanceTimersByTimeAsync(60_000);
  expect(notebookLoadCount).toBe(1);
  expectDiagnostics(['[onLoadDocument]']);
});

it('refuses a stale save whose file Django refuses to load, trying again only after another edit', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  const { session, provider, doc } = notebookClient();
  await vi.waitFor(() => expect(provider.synced).toBe(true));
  notebookReplies = [{ status: 409, body: { version: 'v2' } }];
  notebookLoads = Array.from({ length: 10 }, () => ({ status: 422, body: { code: 'UNREADABLE' } }));
  doc.getText('text').insert(0, 'typed');

  expect(await persist(provider)).toBe('failed');
  expect(session.snapshot().saveRefusal).toBe('UNREADABLE');
  const loads = notebookLoadCount;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(notebookLoadCount).toBe(loads);
});

function encodeState(doc: Y.Doc) {
  return Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
}

function stateWithUnknownNode() {
  const doc = new Y.Doc();
  doc.get('root-v2', Y.XmlElement).insert(0, [new Y.XmlElement('unknown')]);
  return encodeState(doc);
}

function expectUnconvertibleReported() {
  const refusals = vi.mocked(console.error).mock.calls.filter(args => args[0] === 'collaboration.state-unconvertible');
  expect(vi.mocked(reportHandledError).mock.calls).toEqual(refusals.map(() => [expect.objectContaining({ message: expect.stringContaining('not registered') })]));
  vi.mocked(reportHandledError).mockClear();
}

it('refuses a notebook room\'s save whose state holds a node it doesn\'t know, writing nothing to its file', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  const { session, provider, doc } = notebookClient();
  await vi.waitFor(() => expect(provider.synced).toBe(true));
  doc.get('root-v2', Y.XmlElement).insert(0, [new Y.XmlElement('unknown')]);

  expect(await persist(provider)).toBe('failed');
  expect(session.snapshot().saveRefusal).toBe('UNREADABLE_STATE');
  await vi.advanceTimersByTimeAsync(60_000);
  expect(notebookSaves).toEqual([]);
  provider.disconnect();
  await vi.waitFor(() => expect(runtime.server.hocuspocus.documents.size).toBe(0));
  expectUnconvertibleReported();
  expectDiagnostics(['collaboration.state-unconvertible']);
});

it('stops a client connecting to a notebook room whose state holds a node it doesn\'t know', async () => {
  notebookLoads = [{ status: 200, body: { version: 'v2', state: stateWithUnknownNode(), tree: { id: null, children: [] } } }];
  const { session } = notebookClient();

  await vi.waitFor(() => expect(session.snapshot().denial).toBe('state-refused'));
  expect(notebookSaves).toEqual([]);
  expectUnconvertibleReported();
  expectDiagnostics(['collaboration.state-unconvertible', '[onLoadDocument]']);
});

it('keeps the file version a notebook room applied when the save after it fails', async () => {
  const provider = connect('notebook:ws');
  await expect.poll(() => provider.synced).toBe(true);
  provider.document.getText('text').insert(0, 'typed');
  await expect.poll(() => provider.unsyncedChanges).toBe(0);
  notebookReplies = [{ status: 409, body: { version: 'v2', tree: { id: null, children: [] } } }, 'dropped'];
  notebookLoads = [{ status: 200, body: { version: 'v2', state: null } }];
  expect(await persist(provider)).toBe('failed');

  expect(await persist(provider)).toBe('persisted');
  expect(notebookSaves.slice(0, 3)).toEqual(['v1', 'v2', 'v2']);
});

function noticeNotebook(notebook: string, headers: Record<string, string> = { [INTERNAL_SECRET_HEADER]: secret }) {
  return fetch(`${origin}/internal/notebooks/${notebook}/changed`, { method: 'POST', headers, body: '{}' });
}

function stateWith(value: string) {
  const doc = new Y.Doc();
  doc.getText('file').insert(0, value);
  return encodeState(doc);
}

function noticeAccess(notebook: string, userIds: string[], headers: Record<string, string> = { [INTERNAL_SECRET_HEADER]: secret }, link?: true) {
  return fetch(`${origin}/internal/notebooks/${notebook}/access-changed`, { method: 'POST', headers, body: JSON.stringify({ userIds, link }) });
}

function noticeLinkChanged(notebook: string) {
  return noticeAccess(notebook, [], undefined, true);
}

const signedOut = { origin: 'http://remdo.test' };

function refusal(provider: HocuspocusProvider) {
  return new Promise<string>(resolve => {
    provider.on('authenticationFailed', ({ reason }: { reason: string }) => resolve(reason));
  });
}

function roomText(room: string) {
  return runtime.server.hocuspocus.documents.get(room)!.getText('text').toString();
}

it('refuses a viewer\'s edits while the room\'s editors keep editing', async () => {
  viewers.add('ann');
  const ann = connect('notebook:ws', { cookie: 'user=ann', origin: 'http://remdo.test' });
  const bob = connect('notebook:ws', { cookie: 'user=bob', origin: 'http://remdo.test' });
  await expect.poll(() => ann.synced && bob.synced).toBe(true);

  bob.document.getText('text').insert(0, 'bob');
  await expect.poll(() => ann.document.getText('text').toString()).toBe('bob');
  ann.document.getText('text').insert(0, 'ann ');
  // Handled after the edit sent before it on the same connection.
  expect(await persist(ann)).toBe('persisted');

  expect(roomText('notebook:ws')).toBe('bob');
  expect(bob.document.getText('text').toString()).toBe('bob');
  expect(await persist(bob)).toBe('persisted');
  expect(text(persisted)).toBe('bob');
});

it('reconnects only the members an access notice names, under their current access', async () => {
  const ann = connect('notebook:ws', { cookie: 'user=ann', origin: 'http://remdo.test' });
  const bob = connect('notebook:ws', { cookie: 'user=bob', origin: 'http://remdo.test' });
  await expect.poll(() => ann.synced && bob.synced).toBe(true);
  const authorized = authorizations;
  viewers.add('ann');

  expect((await noticeAccess('ws', ['ann'], {})).status).toBe(403);
  expect((await noticeAccess('ws', ['ann'])).status).toBe(204);

  // The provider waits a second before reconnecting.
  await expect.poll(() => authorizations, { timeout: 5000 }).toBe(authorized + 1);
  await expect.poll(() => ann.isAuthenticated && ann.synced).toBe(true);
  ann.document.getText('text').insert(0, 'ann');
  expect(await persist(ann)).toBe('persisted');
  bob.document.getText('text').insert(0, 'bob');
  expect(await persist(bob)).toBe('persisted');
  expect(roomText('notebook:ws')).toBe('bob');
  expect(authorizations).toBe(authorized + 1);
});

it('refuses what a connection authorized before an access notice sends, and reconnects it', async () => {
  const held = createDeferred();
  holdAuthorize = held.promise;
  const ann = connect('notebook:ws', { cookie: 'user=ann', origin: 'http://remdo.test' });
  await expect.poll(() => authorizations).toBe(1);
  // Queued until authorization completes, then handled before the connection joins its room.
  ann.document.getText('text').insert(0, 'early ');
  viewers.add('ann');

  expect((await noticeAccess('ws', ['ann'])).status).toBe(204);
  holdAuthorize = undefined;
  held.resolve();

  // The provider waits a second before reconnecting.
  await expect.poll(() => authorizations, { timeout: 5000 }).toBe(2);
  await expect.poll(() => ann.isAuthenticated && ann.synced).toBe(true);
  ann.document.getText('text').insert(0, 'ann');
  expect(await persist(ann)).toBe('persisted');
  expect(roomText('notebook:ws')).toBe('');
});

it('opens a room read-only to its link and closes only the link\'s connections when the link changes', async () => {
  linkKey = 'old';
  const visitor = connect('notebook:ws', signedOut, 'old');
  const ann = connect('notebook:ws', { cookie: 'user=ann', origin: 'http://remdo.test' });
  await expect.poll(() => visitor.synced && ann.synced).toBe(true);
  ann.document.getText('text').insert(0, 'ann');
  await expect.poll(() => visitor.document.getText('text').toString()).toBe('ann');
  visitor.document.getText('text').insert(3, ' visitor');
  // Handled after the edit sent before it on the same connection.
  expect(await persist(visitor)).toBe('persisted');
  expect(roomText('notebook:ws')).toBe('ann');
  const authorized = authorizations;
  linkKey = 'new';

  const refused = refusal(visitor);
  expect((await noticeLinkChanged('ws')).status).toBe(204);

  // The provider waits a second before reconnecting.
  expect(await refused).toBe('permission-denied');
  expect(authorizations).toBe(authorized + 1);
  ann.document.getText('text').insert(3, '!');
  expect(await persist(ann)).toBe('persisted');
  expect(roomText('notebook:ws')).toBe('ann!');
  expectDiagnostics(['[onAuthenticate]']);
});

it.each([
  ['a character no header carries', 'a\nb'],
  ['a length past any key', 'a'.repeat(65)],
])('refuses a link key no link could have, with %s, without asking Django', async (_, key) => {
  const visitor = connect('notebook:ws', signedOut, key);
  expect(await refusal(visitor)).toBe('permission-denied');
  expect(authorizations).toBe(0);
  expectDiagnostics(['[onAuthenticate]']);
});

const readOnlyConnections = [
  ['a member who can view', () => {
    viewers.add('bob');
    return connect('notebook:ws', { cookie: 'user=bob', origin: 'http://remdo.test' });
  }],
  ['a link\'s visitor', () => {
    linkKey = 'key';
    return connect('notebook:ws', signedOut, 'key');
  }],
] as const;

it.each(readOnlyConnections)('keeps the presence of %s out of the room', async (_, connectReader) => {
  const ann = connect('notebook:ws', { cookie: 'user=ann', origin: 'http://remdo.test' });
  const reader = connectReader();
  await expect.poll(() => ann.synced && reader.synced).toBe(true);
  ann.awareness!.setLocalStateField('user', { name: 'Ann' });
  await expect.poll(() => reader.awareness!.getStates().has(ann.document.clientID)).toBe(true);

  reader.awareness!.setLocalStateField('user', { name: 'Ann (owner)' });
  // A removal of Ann's presence, as a hand-built client could send.
  reader.awareness!.states.delete(ann.document.clientID);
  reader.awareness!.emit('update', [{ added: [], updated: [], removed: [ann.document.clientID] }, 'forged']);
  // Handled after the presence sent before it on the same connection.
  expect(await persist(reader)).toBe('persisted');

  const room = runtime.server.hocuspocus.documents.get('notebook:ws')!.awareness.getStates();
  expect([...room.keys()]).toEqual([ann.document.clientID]);
});

it.each(readOnlyConnections)('answers the persistence request of %s at once, without storing', async (_, connectReader) => {
  const ann = connect('notebook:ws', { cookie: 'user=ann', origin: 'http://remdo.test' });
  const reader = connectReader();
  await expect.poll(() => ann.synced && reader.synced).toBe(true);
  ann.document.getText('text').insert(0, 'ann');
  await expect.poll(() => reader.document.getText('text').toString()).toBe('ann');
  const stored = stores.length;

  expect(await persist(reader)).toBe('persisted');

  expect(stores).toHaveLength(stored);
});

it('closes a link connection authorized before a notice changing the link', async () => {
  linkKey = 'old';
  const held = createDeferred();
  holdAuthorize = held.promise;
  const visitor = connect('notebook:ws', signedOut, 'old');
  await expect.poll(() => authorizations).toBe(1);
  linkKey = undefined;

  const refused = refusal(visitor);
  expect((await noticeLinkChanged('ws')).status).toBe(204);
  holdAuthorize = undefined;
  held.resolve();

  expect(await refused).toBe('permission-denied');
  expectDiagnostics(['[onAuthenticate]']);
});

it('merges a changed file into an open notebook room at once, keeping what its clients typed', async () => {
  const provider = connect('notebook:ws');
  await expect.poll(() => provider.synced).toBe(true);
  provider.document.getText('text').insert(0, 'typed');
  await expect.poll(() => provider.unsyncedChanges).toBe(0);
  notebookLoads = [{ status: 200, body: { version: 'v2', state: stateWith('from file') } }];

  expect((await noticeNotebook('ws')).status).toBe(202);

  await expect.poll(() => provider.document.getText('file').toString()).toBe('from file');
  expect(provider.document.getText('text').toString()).toBe('typed');
  expect(await persist(provider)).toBe('persisted');
  expect(notebookSaves.at(-1)).toBe('v2');
});

it('refuses a notebook notice without the internal secret and ignores one for a closed room', async () => {
  expect((await noticeNotebook('ws', {})).status).toBe(403);
  expect((await noticeNotebook('ws')).status).toBe(202);
  expect(notebookLoadCount).toBe(0);
});

it('merges a file changed while its notebook room was still loading', async () => {
  const held = createDeferred();
  holdNotebookLoad = held.promise;
  const provider = connect('notebook:ws');
  await expect.poll(() => notebookLoadCount).toBe(1);
  notebookLoads = [{ status: 200, body: { version: 'v1', state: null } }, { status: 200, body: { version: 'v2', state: stateWith('from file') } }];

  expect((await noticeNotebook('ws')).status).toBe(202);
  holdNotebookLoad = undefined;
  held.resolve();

  await expect.poll(() => provider.document.getText('file').toString()).toBe('from file');
});

it('unloads a notebook room whose clients leave while it takes a changed file', async () => {
  const provider = connect('notebook:ws');
  await expect.poll(() => provider.synced).toBe(true);
  const held = createDeferred();
  holdNotebookLoad = held.promise;
  notebookLoads = [{ status: 200, body: { version: 'v2', state: stateWith('from file') } }];
  expect((await noticeNotebook('ws')).status).toBe(202);
  await expect.poll(() => notebookLoadCount).toBe(2);

  provider.destroy();
  await expect.poll(() => runtime.server.hocuspocus.getConnectionsCount()).toBe(0);
  held.resolve();

  await expect.poll(() => runtime.server.hocuspocus.documents.size).toBe(0);
});

it('closes a notebook room deleted while its stale save takes the file', async () => {
  const provider = connect('notebook:ws');
  await expect.poll(() => provider.synced).toBe(true);
  provider.document.getText('text').insert(0, 'typed');
  await expect.poll(() => provider.unsyncedChanges).toBe(0);
  notebookReplies = [{ status: 409, body: { version: 'v2' } }];
  notebookLoads = [{ status: 404, body: {} }];
  const disconnected = new Promise<void>(resolve => provider.on('close', () => resolve()));

  expect(await persist(provider)).toBe('failed');
  await disconnected;
  provider.configuration.websocketProvider.disconnect();
  await expect.poll(() => runtime.server.hocuspocus.documents.size).toBe(0);
});

it('retries a failed take, so idle clients see the file', async () => {
  const provider = connect('notebook:ws');
  await expect.poll(() => provider.synced).toBe(true);
  notebookLoads = [{ status: 503, body: {} }, { status: 200, body: { version: 'v2', state: stateWith('from file') } }];
  notebookReplies = [{ status: 409, body: { version: 'v2' } }];

  expect((await noticeNotebook('ws')).status).toBe(202);

  await expect.poll(() => provider.document.getText('file').toString(), { timeout: 5000 }).toBe('from file');
});

it('closes a notebook room a notice finds deleted', async () => {
  const provider = connect('notebook:ws');
  await expect.poll(() => provider.synced).toBe(true);
  notebookLoads = [{ status: 404, body: {} }];
  const disconnected = new Promise<void>(resolve => provider.on('close', () => resolve()));

  expect((await noticeNotebook('ws')).status).toBe(202);

  await disconnected;
});

it('takes a file whose notice it failed to take when its next save is stale', async () => {
  const provider = connect('notebook:ws');
  await expect.poll(() => provider.synced).toBe(true);
  notebookLoads = [{ status: 503, body: {} }, { status: 200, body: { version: 'v2', state: stateWith('from file') } }];
  expect((await noticeNotebook('ws')).status).toBe(202);
  await expect.poll(() => notebookLoadCount).toBe(2);

  notebookReplies = [{ status: 409, body: { version: 'v2' } }];
  provider.document.getText('text').insert(0, 'typed');
  expect(await persist(provider)).toBe('persisted');

  expect(provider.document.getText('file').toString()).toBe('from file');
  expect(notebookSaves.at(-1)).toBe('v2');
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
  const provider = connect('notebook:ws');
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

  expect(vi.mocked(console.warn).mock.calls).toEqual([['collaboration.many-client-ids', 'notebook:ws', 5001]]);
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
