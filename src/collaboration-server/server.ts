import { Buffer } from 'node:buffer';
import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { Server } from '@hocuspocus/server';
import type { Document } from '@hocuspocus/server';
import { Database } from '@hocuspocus/extension-database';
import * as Y from 'yjs';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import { createEditorHandler } from '../headless/editor-handler';
import { applyTree, saveTree } from '../headless/outline-tree/yjs';
import type { Document as OutlineDocument } from '../headless/outline-tree/tree';
import { DJANGO_REQUEST_TIMEOUT_MS, isBearer, requestDjango } from '#platform/net/django-request';
import { decodePersistenceMessage, encodePersistenceMessage } from '#platform/net/persistence-barrier';
import { COLLABORATION_AUTHORIZATION_REJECTED } from '#platform/net/authorization-error';
import { LOAD_REFUSED } from '#platform/net/collaboration-errors';
import {
  DOCUMENT_LIST_CHANGED,
  DOCUMENT_LIST_KEEPALIVE,
  DOCUMENT_LIST_KEEPALIVE_INTERVAL_MS,
  DOCUMENT_LIST_PATH,
} from '#platform/net/document-list-socket';
import { workspaceRoom, workspaceOfRoom as workspaceOf } from '#platform/net/workspace-room';

export const INTERNAL_SECRET_HEADER = 'X-Remdo-Collaboration-Secret';

const WORKSPACE_NOTICE = /^\/internal\/workspaces\/([^/]+)\/changed$/u;

interface WorkspaceContent { version: string | null; state?: string | null; tree?: OutlineDocument }

// A file taken into a room is already in its row, so taking it schedules no save.
const TAKEN = { source: 'local', skipStoreHooks: true } as const;

// Every Yjs client ID stays in the state each load and save carries; 5000 cost about 115 KB and
// 13 ms per save, well before either slows a room.
const MANY_CLIENT_IDS = 5000;

interface ServerOptions {
  port: number;
  apiOrigin: string;
  secret: string;
  appOrigin: string;
  documentSlots?: number;
}

class CollaborationUnavailable extends Error {
  readonly reason = 'collaboration.service-unavailable';
  constructor(message = 'collaboration.service-unavailable') { super(message); }
}

class AuthorizationRejected extends Error {
  readonly reason = COLLABORATION_AUTHORIZATION_REJECTED;
  constructor() { super(COLLABORATION_AUTHORIZATION_REJECTED); }
}

class DocumentDeleted extends Error {
  constructor() { super('collaboration.document-deleted'); }
}

// Django refused a workspace room's file for good: a save, retried only after another edit, or a
// load, whose `reason` stops its clients reconnecting.
class FileRefused extends Error {
  readonly reason = LOAD_REFUSED;
  readonly code: string;
  constructor(body: Buffer) {
    super('collaboration.file-refused');
    this.code = (JSON.parse(body.toString()) as { code: string }).code;
  }
}

export function createCollaborationServer({ port, apiOrigin, secret, appOrigin, documentSlots = 1 }: ServerOptions) {
  if (!secret) throw new Error('COLLAB_INTERNAL_SECRET is required.');
  const editorRequests = new Set<Promise<void>>();
  const handleEditor = createEditorHandler(appOrigin, documentSlots);
  const dirty = new Map<Document, number>();
  const deleted = new WeakSet<Document>();
  const retries = new Map<Document, ReturnType<typeof setTimeout>>();
  const retryDelays = new Map<Document, number>();
  const documentListSockets = new Map<string, Set<WebSocket>>();
  const documentListServer = new WebSocketServer({ noServer: true });
  const documentListKeepalive = setInterval(() => {
    for (const listeners of documentListSockets.values()) {
      for (const listener of listeners) listener.send(DOCUMENT_LIST_KEEPALIVE);
    }
  }, DOCUMENT_LIST_KEEPALIVE_INTERVAL_MS);
  const queuedSaves = new Map<Document, Promise<void>>();
  // A loaded workspace room's file version, which its Yjs state holds.
  const workspaceVersions = new WeakMap<Document, string | null>();
  // The user ID of a workspace room's latest editor, who authors its next save.
  const workspaceEditors = new WeakMap<Document, string>();
  const queuedTakes = new Map<Document, Promise<void>>();
  const warnedClientIds = new WeakSet<Document>();
  // By room name, so a client joining a room reloaded since its save was refused still learns it.
  const saveRefusals = new Map<string, string>();
  let revision = 0;
  let stopping = false;
  let server: Server;
  const authorizedOperator = (value: string | undefined) => {
    const received = Buffer.from(value ?? '');
    const expected = Buffer.from(secret);
    return received.length === expected.length && timingSafeEqual(received, expected);
  };
  const endpoint = (room: string, operation: string) => {
    const workspace = workspaceOf(room);
    const path = workspace === null ? `documents/${encodeURIComponent(room)}` : `workspaces/${encodeURIComponent(workspace)}`;
    return new URL(`/internal/collaboration/${path}/${operation}`, apiOrigin);
  };
  const internalHeaders = { [INTERNAL_SECRET_HEADER]: secret, Host: new URL(appOrigin).host };

  // A WebSocket, unlike a long-lived HTTP response, holds none of the browser's
  // few HTTP/1.1 connections per host, so open tabs cannot starve API requests.
  // Sharing the collaboration path keeps every gateway and proxy rule routing it.
  async function openDocumentListSocket(request: IncomingMessage, socket: Duplex, head: Buffer) {
    const reject = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    // Nothing else listens until the upgrade completes, so a client reset while
    // the session is checked would otherwise crash the hub.
    const ignoreReset = () => {};
    socket.on('error', ignoreReset);
    let session: Awaited<ReturnType<typeof requestDjango>>;
    try {
      session = await requestDjango(new URL('/internal/collaboration/session', apiOrigin), {
        headers: { ...internalHeaders, Cookie: request.headers.cookie ?? '', Origin: request.headers.origin ?? '' },
        signal: AbortSignal.timeout(DJANGO_REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      console.error('collaboration.document-list-session-unreachable', error);
      reject('503 Service Unavailable');
      return;
    }
    if (!session.ok && session.status !== 403) {
      console.error('collaboration.document-list-session-failed', session.status);
    }
    if (!session.ok || stopping || socket.destroyed) {
      reject(session.status === 403 ? '403 Forbidden' : '503 Service Unavailable');
      return;
    }
    const { userId } = JSON.parse(session.body.toString()) as { userId: string };
    socket.off('error', ignoreReset);
    documentListServer.handleUpgrade(request, socket, head, (listener) => {
      const listeners = documentListSockets.get(userId) ?? new Set();
      documentListSockets.set(userId, listeners);
      listeners.add(listener);
      // ws closes the socket after reporting a malformed frame; unhandled, the
      // report would crash the hub.
      listener.on('error', () => {});
      listener.once('close', () => {
        listeners.delete(listener);
        if (!listeners.size) documentListSockets.delete(userId);
      });
    });
  }

  async function relayDocumentListNotice(request: IncomingMessage, response: ServerResponse) {
    if (!authorizedOperator(request.headers[INTERNAL_SECRET_HEADER.toLowerCase()] as string | undefined)) {
      response.writeHead(403).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const { userIds } = JSON.parse(Buffer.concat(chunks).toString()) as { userIds: string[] };
    for (const userId of userIds) {
      for (const listener of documentListSockets.get(userId) ?? []) listener.send(DOCUMENT_LIST_CHANGED);
    }
    response.writeHead(204).end();
  }

  function putWorkspace(name: string, doc: Y.Doc, version: string | null, load: boolean, author?: string) {
    const { tree, state } = saveTree(doc);
    return requestDjango(endpoint(name, 'content'), {
      method: 'PUT',
      headers: { ...internalHeaders, 'Content-Type': 'application/json' },
      body: Buffer.from(JSON.stringify({ state: Buffer.from(state).toString('base64'), tree, version, load, author })),
      signal: AbortSignal.timeout(DJANGO_REQUEST_TIMEOUT_MS),
    });
  }

  /**
   * Save a workspace room's tree as its file, with its state. A file changed since the state's
   * version is first taken into the room, and the save tried again.
   */
  async function saveWorkspaceRoom(document: Document) {
    for (;;) {
      const response = await putWorkspace(document.name, document, workspaceVersions.get(document) ?? null, false, workspaceEditors.get(document));
      if (response.status !== 409) {
        if (response.ok) workspaceVersions.set(document, (JSON.parse(response.body.toString()) as WorkspaceContent).version);
        return response;
      }
      await takeFile(document);
    }
  }

  /**
   * Merge the file into an open room as a Yjs update: its row's state, which the room holds,
   * with the file applied and saved. Concurrent typing merges as another client's would.
   */
  async function takeFile(document: Document) {
    const { state, version } = await loadWorkspaceState(document.name, Y.encodeStateVector(document));
    Y.applyUpdate(document, state, TAKEN);
    workspaceVersions.set(document, version);
  }

  // As with saves, a take not yet started covers every change before it starts.
  function requestTake(document: Document) {
    const queued = queuedTakes.get(document);
    if (queued) return queued;
    const next = document.saveMutex.runExclusive(() => {
      queuedTakes.delete(document);
      return takeFile(document);
    });
    queuedTakes.set(document, next);
    return next;
  }

  function retire(document: Document) {
    deleted.add(document);
    saveRefusals.delete(document.name);
    dirty.delete(document);
    forgetRetry(document);
    server.hocuspocus.closeConnections(document.name);
  }

  async function writeState(document: Document) {
    if (deleted.has(document)) throw new DocumentDeleted();
    if (document.store.clients.size > MANY_CLIENT_IDS && !warnedClientIds.has(document)) {
      warnedClientIds.add(document);
      console.warn('collaboration.many-client-ids', document.name, document.store.clients.size);
    }
    const savedRevision = dirty.get(document);
    try {
      const response = workspaceOf(document.name) === null
        ? await requestDjango(endpoint(document.name, 'content'), {
          method: 'PUT',
          headers: { ...internalHeaders, 'Content-Type': 'application/octet-stream' },
          body: Buffer.from(Y.encodeStateAsUpdate(document)),
          signal: AbortSignal.timeout(DJANGO_REQUEST_TIMEOUT_MS),
        })
        : await saveWorkspaceRoom(document);
      if (response.status === 404) throw new DocumentDeleted();
      if (response.status === 422) throw new FileRefused(response.body);
      if (!response.ok) throw new Error('collaboration.store-failed');
      if (dirty.get(document) === savedRevision) dirty.delete(document);
      forgetRetry(document);
      showSaveRefusal(document, null);
    } catch (error) {
      if (error instanceof DocumentDeleted) retire(document);
      if (error instanceof FileRefused) {
        // The refused edits stay with the room's clients; the next edit tries again.
        if (dirty.get(document) === savedRevision) dirty.delete(document);
        forgetRetry(document);
        showSaveRefusal(document, error.code);
      }
      if (error instanceof DocumentDeleted || error instanceof FileRefused) throw error;
      scheduleRetry(document);
      // Hocuspocus logs hook failures: never attach the request, content, or original error.
      throw new Error('collaboration.store-failed');
    }
  }

  function showSaveRefusal(document: Document, code: string | null) {
    if (workspaceOf(document.name) === null || (saveRefusals.get(document.name) ?? null) === code) return;
    if (code === null) saveRefusals.delete(document.name);
    else saveRefusals.set(document.name, code);
    document.broadcastStateless(encodePersistenceMessage({ type: 'save-refused', code }));
  }

  /**
   * A workspace room's state, as its row holds it, with the current file applied and saved when the
   * row doesn't hold it, so every load or take after one change gives the same state.
   */
  async function loadWorkspaceState(name: string, known?: Uint8Array) {
    const loaded = JSON.parse((await loadContent(endpoint(name, 'content'))).toString()) as WorkspaceContent;
    const doc = new Y.Doc();
    if (loaded.state) Y.applyUpdate(doc, Buffer.from(loaded.state, 'base64'));
    let { version, tree } = loaded;
    while (tree) {
      applyTree(doc, tree);
      const response = await putWorkspace(name, doc, version, true).catch(() => null);
      if (response?.status === 422) throw new FileRefused(response.body);
      if (!response || (!response.ok && response.status !== 409)) throw new CollaborationUnavailable('collaboration.load-failed');
      ({ version, tree } = JSON.parse(response.body.toString()) as WorkspaceContent);
    }
    const state = Y.encodeStateAsUpdate(doc, known);
    doc.destroy();
    return { state, version };
  }

  async function loadWorkspaceRoom(document: Document) {
    const { state, version } = await loadWorkspaceState(document.name);
    workspaceVersions.set(document, version);
    return state;
  }

  async function takeNotice(request: IncomingMessage, response: ServerResponse, workspace: string) {
    if (!authorizedOperator(request.headers[INTERNAL_SECRET_HEADER.toLowerCase()] as string | undefined)) {
      response.writeHead(403).end();
      return;
    }
    request.resume();
    response.writeHead(202).end();
    const room = workspaceRoom(workspace);
    let document: Document | undefined;
    try {
      // A room still loading may have read the file before the change.
      document = server.hocuspocus.documents.get(room) ?? await server.hocuspocus.loadingDocuments.get(room);
      if (document && !deleted.has(document)) {
        await requestTake(document);
        // The refused edits may still be in the room, so only a save settles whether the refusal holds.
        if (saveRefusals.has(document.name)) await requestSave(document).catch(() => {});
      }
    } catch (error) {
      if (document && error instanceof DocumentDeleted) retire(document);
      else if (document && error instanceof FileRefused) showSaveRefusal(document, error.code);
      // A failed take leaves the room behind its row, so a retried save is stale and takes the file.
      else if (document) scheduleRetry(document);
    }
    // Clients that left during the take found the room busy and left it loaded.
    if (document) await server.hocuspocus.unloadDocument(document);
  }

  async function loadContent(url: URL) {
    let response: Awaited<ReturnType<typeof requestDjango>>;
    try {
      response = await requestDjango(url, { headers: internalHeaders, signal: AbortSignal.timeout(DJANGO_REQUEST_TIMEOUT_MS) });
    } catch {
      throw new CollaborationUnavailable('collaboration.load-failed');
    }
    if (response.status === 404) throw new DocumentDeleted();
    if (response.status === 422) throw new FileRefused(response.body);
    if (!response.ok) throw new CollaborationUnavailable('collaboration.load-failed');
    return response.body;
  }

  function forgetRetry(document: Document) {
    clearTimeout(retries.get(document));
    retries.delete(document);
    retryDelays.delete(document);
  }

  function scheduleRetry(document: Document) {
    if (retries.has(document) || stopping || deleted.has(document)) return;
    const delay = Math.min((retryDelays.get(document) ?? 500) * 2, 30_000);
    retryDelays.set(document, delay);
    retries.set(document, setTimeout(() => {
      retries.delete(document);
      void flush(document).catch(() => {});
    }, delay));
  }

  function save(document: Document) {
    return document.saveMutex.runExclusive(() => writeState(document));
  }

  // A save not yet started already covers every update received before it
  // starts, so later requests share it: at most one save runs and one waits.
  function requestSave(document: Document) {
    const queued = queuedSaves.get(document);
    if (queued) return queued;
    const next = document.saveMutex.runExclusive(() => {
      queuedSaves.delete(document);
      return writeState(document);
    });
    queuedSaves.set(document, next);
    return next;
  }

  async function flush(document: Document) {
    try {
      await save(document);
    } finally {
      await server.hocuspocus.unloadDocument(document);
    }
  }

  server = new Server({
    address: '127.0.0.1',
    port,
    quiet: true,
    stopOnSignals: false,
    debounce: 1000,
    maxDebounce: 5000,
    extensions: [new Database({
      fetch: async ({ document, documentName }) => {
        if (workspaceOf(documentName) !== null) return loadWorkspaceRoom(document);
        const bytes = new Uint8Array(await loadContent(endpoint(documentName, 'content')));
        return bytes.length ? bytes : null;
      },
      store: async ({ document }) => {
        try {
          await writeState(document);
        } catch (error) {
          // A deleted registry row or a refused save is terminal. Let Hocuspocus finish
          // unloading; persistence requests still fail rather than acknowledge a SQL commit.
          if (!(error instanceof DocumentDeleted || error instanceof FileRefused)) throw error;
        }
      },
    })],
    async onUpgrade({ request, socket, head }) {
      if (!stopping && request.url === DOCUMENT_LIST_PATH) {
        await openDocumentListSocket(request, socket, head);
        // eslint-disable-next-line no-throw-literal
        throw null;
      }
      // Accepted editor requests can acquire their document after shutdown starts.
      const drainingEditor = editorRequests.size > 0 && isBearer(request.headers.authorization)
        && authorizedOperator(request.headers[INTERNAL_SECRET_HEADER.toLowerCase()] as string | undefined);
      if ((stopping && !drainingEditor) || request.url !== '/collaboration'
        || (!request.headers.origin && !isBearer(request.headers.authorization)
          && !authorizedOperator(request.headers[INTERNAL_SECRET_HEADER.toLowerCase()] as string | undefined))) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        // Hocuspocus uses an empty rejection to stop its default handler.
        // eslint-disable-next-line no-throw-literal
        throw null;
      }
    },
    async onAuthenticate({ documentName, requestHeaders }) {
      const authorization = requestHeaders.get('authorization');
      const operator = !isBearer(authorization)
        && authorizedOperator(requestHeaders.get(INTERNAL_SECRET_HEADER) ?? undefined);
      const headers: Record<string, string> = { ...internalHeaders };
      if (operator) headers['X-Remdo-Collaboration-Operator'] = '1';
      else if (isBearer(authorization)) headers.Authorization = authorization!;
      else {
        headers.Cookie = requestHeaders.get('cookie') ?? '';
        headers.Origin = requestHeaders.get('origin') ?? '';
      }
      let response: Awaited<ReturnType<typeof requestDjango>>;
      try {
        response = await requestDjango(endpoint(documentName, 'authorize'), {
          headers, signal: AbortSignal.timeout(DJANGO_REQUEST_TIMEOUT_MS),
        });
      } catch {
        throw new CollaborationUnavailable();
      }
      if (response.status === 401) throw new AuthorizationRejected();
      if ([403, 404].includes(response.status)) throw new Error('collaboration.access-denied');
      if (!response.ok) throw new CollaborationUnavailable();
      if (workspaceOf(documentName) === null) return { operator };
      const { userId } = JSON.parse(response.body.toString()) as { userId?: string };
      return { operator, userId };
    },
    // A client that missed the save changing it, such as one reconnecting, still learns the state.
    async connected({ connection }) {
      if (workspaceOf(connection.document.name) !== null) {
        const code = saveRefusals.get(connection.document.name) ?? null;
        connection.sendStateless(encodePersistenceMessage({ type: 'save-refused', code }));
      }
    },
    async onStateless({ connection, document, payload }) {
      const message = decodePersistenceMessage(payload);
      if (message?.type !== 'persist') return;
      try {
        await requestSave(document);
        connection.sendStateless(encodePersistenceMessage({ type: 'persisted', id: message.id }));
      } catch {
        connection.sendStateless(encodePersistenceMessage({ type: 'persist-failed', id: message.id }));
      }
    },
    async onChange({ context, document, transactionOrigin }) {
      if (deleted.has(document) || transactionOrigin === TAKEN) return;
      dirty.set(document, ++revision);
      const userId: string | undefined = context?.userId;
      if (userId && workspaceOf(document.name) !== null) workspaceEditors.set(document, userId);
    },
    async beforeUnloadDocument({ document }) {
      if (dirty.has(document)) {
        scheduleRetry(document);
        throw new Error('collaboration.store-pending');
      }
    },
    async onRequest({ request, response }) {
      const notice = WORKSPACE_NOTICE.exec(request.url ?? '');
      if (request.url === '/ready' && request.method === 'GET') {
        response.writeHead(stopping ? 503 : 200).end();
      } else if (request.url === '/internal/document-list-changed' && request.method === 'POST') {
        await relayDocumentListNotice(request, response);
      } else if (notice && request.method === 'POST') {
        await takeNotice(request, response, notice[1]!);
      } else if (request.url === '/internal/editor' && request.method === 'POST') {
        if (stopping) response.writeHead(503).end();
        else if (!authorizedOperator(request.headers[INTERNAL_SECRET_HEADER.toLowerCase()] as string | undefined)
          || !isBearer(request.headers.authorization ?? '')) response.writeHead(403).end();
        else {
          const work = handleEditor(request, response);
          editorRequests.add(work);
          try { await work; } finally { editorRequests.delete(work); }
        }
      } else response.writeHead(404).end();
      // eslint-disable-next-line no-throw-literal
      throw null;
    },
  });

  return {
    server,
    async stop() {
      stopping = true;
      await Promise.allSettled(editorRequests);
      for (const timer of retries.values()) clearTimeout(timer);
      retries.clear();
      clearInterval(documentListKeepalive);
      for (const listeners of documentListSockets.values()) {
        for (const listener of listeners) listener.terminate();
      }
      const results = await Promise.allSettled([...server.hocuspocus.documents.values()].map(flush));
      if (results.some(result => result.status === 'rejected')) {
        throw new Error('collaboration.shutdown-store-failed');
      }
      await server.destroy();
    },
  };
}
