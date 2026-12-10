import { Buffer } from 'node:buffer';
import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { Server } from '@hocuspocus/server';
import type { Connection, Document } from '@hocuspocus/server';
import { Database } from '@hocuspocus/extension-database';
import * as Y from 'yjs';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import { applyTree, saveTree } from '../headless/outline-tree/yjs';
import type { Document as OutlineDocument } from '../headless/outline-tree/tree';
import { DJANGO_REQUEST_TIMEOUT_MS, requestDjango } from '#platform/net/django-request';
import { decodePersistenceMessage, encodePersistenceMessage } from '#platform/net/persistence-barrier';
import { LOAD_REFUSED, STATE_REFUSED } from '#platform/net/collaboration-errors';
import { reportHandledError } from '#platform/server-error-reporting';
import {
  DOCUMENT_LIST_CHANGED,
  DOCUMENT_LIST_KEEPALIVE,
  DOCUMENT_LIST_KEEPALIVE_INTERVAL_MS,
  DOCUMENT_LIST_PATH,
} from '#platform/net/document-list-socket';
import { isPossibleLinkKey, LINK_KEY_HEADER, notebookRoom, notebookOfRoom as notebookOf } from '#platform/net/notebook-room';

export const INTERNAL_SECRET_HEADER = 'X-Remdo-Collaboration-Secret';

const NOTEBOOK_NOTICE = /^\/internal\/notebooks\/([^/]+)\/changed$/u;
const ACCESS_NOTICE = /^\/internal\/notebooks\/([^/]+)\/access-changed$/u;

interface NotebookContent { version: string | null; state?: string | null; tree?: OutlineDocument }

// A file taken into a room is already in its row, so taking it schedules no save.
const TAKEN = { source: 'local', skipStoreHooks: true } as const;

// Every Yjs client ID stays in the state each load and save carries; 5000 cost about 115 KB and
// 13 ms per save, well before either slows a room.
const MANY_CLIENT_IDS = 5000;

// Whom an access notice names: a user, or everyone holding the notebook's link.
const LINK_HOLDERS = '\0link';

interface AccessContext { userId?: string; accessSubject: string; accessChangesSeen: number }

interface AccessNotice { userIds: string[]; link?: boolean }

interface ServerOptions {
  port: number;
  apiOrigin: string;
  secret: string;
  appOrigin: string;
}

class CollaborationUnavailable extends Error {
  readonly reason = 'collaboration.service-unavailable';
  constructor(message = 'collaboration.service-unavailable') { super(message); }
}

class DocumentDeleted extends Error {
  constructor() { super('collaboration.document-deleted'); }
}

// Django refused a notebook room's file for good, or the room its own state: a save, retried only
// after another edit, or a load, whose `reason` stops its clients reconnecting.
class FileRefused extends Error {
  readonly code: string;
  readonly reason: string;
  constructor(code: string, reason = LOAD_REFUSED) {
    super('collaboration.file-refused');
    this.code = code;
    this.reason = reason;
  }
}

// A save that ended for good: retrying it would save nothing.
function isTerminal(error: unknown): error is DocumentDeleted | FileRefused {
  return error instanceof DocumentDeleted || error instanceof FileRefused;
}

function refusal(body: Buffer) {
  return new FileRefused((JSON.parse(body.toString()) as { code: string }).code);
}

// A room's state that doesn't convert whole, as one holding a node type this version doesn't know,
// fails the same way every time, so the room refuses it as Django refuses a file.
function convertible<A extends unknown[], T>(name: string, convert: (...args: A) => T, ...args: A): T {
  try {
    return convert(...args);
  } catch (error) {
    console.error('collaboration.state-unconvertible', name);
    reportHandledError(error);
    throw new FileRefused('UNREADABLE_STATE', STATE_REFUSED);
  }
}

export function createCollaborationServer({ port, apiOrigin, secret, appOrigin }: ServerOptions) {
  if (!secret) throw new Error('COLLAB_INTERNAL_SECRET is required.');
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
  // A loaded notebook room's file version, which its Yjs state holds.
  const notebookVersions = new WeakMap<Document, string | null>();
  // The user ID of a notebook room's latest editor, who authors its next save.
  const notebookEditors = new WeakMap<Document, string>();
  const queuedTakes = new Map<Document, Promise<void>>();
  const warnedClientIds = new WeakSet<Document>();
  // By room name, so a client joining a room reloaded since its save was refused still learns it.
  const saveRefusals = new Map<string, string>();
  // By connection, so another client's confirmation can't clear a replay its save doesn't hold yet.
  const awaitingSaveConfirmation = new WeakMap<Connection, number>();
  // Numbers access notices; each room and subject maps to its latest, so a connection authorized
  // before one naming its subject stops.
  let accessChanges = 0;
  const accessNotices = new Map<string, number>();
  const accessKey = (room: string, subject: string) => `${room}\0${subject}`;
  const accessChangedSince = (room: string, context: AccessContext) =>
    (accessNotices.get(accessKey(room, context.accessSubject)) ?? 0) > context.accessChangesSeen;
  let revision = 0;
  let stopping = false;
  let server: Server;
  const holdsSecret = (request: IncomingMessage) => {
    const received = Buffer.from((request.headers[INTERNAL_SECRET_HEADER.toLowerCase()] as string | undefined) ?? '');
    const expected = Buffer.from(secret);
    return received.length === expected.length && timingSafeEqual(received, expected);
  };
  // onAuthenticate admits only notebook rooms.
  const endpoint = (room: string, operation: string) =>
    new URL(`/internal/collaboration/notebooks/${encodeURIComponent(notebookOf(room)!)}/${operation}`, apiOrigin);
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

  /** Read a notice naming users or link holders, answering 403 and returning null without the internal secret. */
  async function readNotice(request: IncomingMessage, response: ServerResponse): Promise<AccessNotice | null> {
    if (!holdsSecret(request)) {
      response.writeHead(403).end();
      return null;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    return JSON.parse(Buffer.concat(chunks).toString()) as AccessNotice;
  }

  async function relayDocumentListNotice(request: IncomingMessage, response: ServerResponse) {
    const notice = await readNotice(request, response);
    if (!notice) return;
    for (const userId of notice.userIds) {
      for (const listener of documentListSockets.get(userId) ?? []) listener.send(DOCUMENT_LIST_CHANGED);
    }
    response.writeHead(204).end();
  }

  function putNotebook(name: string, doc: Y.Doc, version: string | null, load: boolean, author?: string) {
    const { tree, state } = convertible(name, saveTree, doc);
    return requestDjango(endpoint(name, 'content'), {
      method: 'PUT',
      headers: { ...internalHeaders, 'Content-Type': 'application/json' },
      body: Buffer.from(JSON.stringify({ state: Buffer.from(state).toString('base64'), tree, version, load, author })),
      signal: AbortSignal.timeout(DJANGO_REQUEST_TIMEOUT_MS),
    });
  }

  /**
   * Save a notebook room's tree as its file, with its state. A file changed since the state's
   * version is first taken into the room, and the save tried again.
   */
  async function saveNotebookRoom(document: Document) {
    for (;;) {
      const response = await putNotebook(document.name, document, notebookVersions.get(document) ?? null, false, notebookEditors.get(document));
      if (response.status !== 409) {
        if (response.ok) notebookVersions.set(document, (JSON.parse(response.body.toString()) as NotebookContent).version);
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
    const { state, version } = await loadNotebookState(document.name, Y.encodeStateVector(document));
    Y.applyUpdate(document, state, TAKEN);
    notebookVersions.set(document, version);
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
      const response = await saveNotebookRoom(document);
      if (response.status === 404) throw new DocumentDeleted();
      if (response.status === 422) throw refusal(response.body);
      if (!response.ok) throw new Error('collaboration.store-failed');
      if (dirty.get(document) === savedRevision) dirty.delete(document);
      forgetRetry(document);
      showSaveSucceeded(document, savedRevision);
    } catch (error) {
      if (error instanceof DocumentDeleted) retire(document);
      if (error instanceof FileRefused) {
        // The refused edits stay with the room's clients; the next edit tries again.
        if (dirty.get(document) === savedRevision) dirty.delete(document);
        forgetRetry(document);
        showSaveRefusal(document, error.code);
      }
      if (isTerminal(error)) throw error;
      scheduleRetry(document);
      // Hocuspocus logs hook failures: never attach the request, content, or original error.
      throw new Error('collaboration.store-failed');
    }
  }

  function showSaveSucceeded(document: Document, savedRevision: number | undefined) {
    const saved = encodePersistenceMessage({ type: 'save-refused', code: null });
    if (saveRefusals.has(document.name)) {
      // A newer change may be a client's replay of the refused edits, which this save doesn't hold.
      if (dirty.has(document)) return;
      saveRefusals.delete(document.name);
      document.broadcastStateless(saved);
      return;
    }
    for (const connection of document.getConnections()) {
      const requested = awaitingSaveConfirmation.get(connection);
      if (requested === undefined || (savedRevision ?? 0) < requested) continue;
      awaitingSaveConfirmation.delete(connection);
      connection.sendStateless(saved);
    }
  }

  function showSaveRefusal(document: Document, code: string) {
    for (const connection of document.getConnections()) awaitingSaveConfirmation.delete(connection);
    if (saveRefusals.get(document.name) === code) return;
    saveRefusals.set(document.name, code);
    document.broadcastStateless(encodePersistenceMessage({ type: 'save-refused', code }));
  }

  /**
   * A notebook room's state, as its row holds it, with the current file applied and saved when the
   * row doesn't hold it, so every load or take after one change gives the same state.
   */
  async function loadNotebookState(name: string, known?: Uint8Array) {
    const loaded = JSON.parse((await loadContent(name)).toString()) as NotebookContent;
    const doc = new Y.Doc();
    if (loaded.state) Y.applyUpdate(doc, Buffer.from(loaded.state, 'base64'));
    let { version, tree } = loaded;
    while (tree) {
      convertible(name, applyTree, doc, tree);
      const response = await putNotebook(name, doc, version, true).catch(() => null);
      if (response?.status === 422) throw refusal(response.body);
      if (!response || (!response.ok && response.status !== 409)) throw new CollaborationUnavailable('collaboration.load-failed');
      ({ version, tree } = JSON.parse(response.body.toString()) as NotebookContent);
    }
    const state = Y.encodeStateAsUpdate(doc, known);
    doc.destroy();
    return { state, version };
  }

  async function loadNotebookRoom(document: Document) {
    const { state, version } = await loadNotebookState(document.name);
    notebookVersions.set(document, version);
    return state;
  }

  async function takeNotice(request: IncomingMessage, response: ServerResponse, notebook: string) {
    if (!holdsSecret(request)) {
      response.writeHead(403).end();
      return;
    }
    request.resume();
    response.writeHead(202).end();
    const room = notebookRoom(notebook);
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

  /**
   * Close the named users' connections to a notebook room, so each reconnects under its current
   * access.
   */
  async function takeAccessNotice(request: IncomingMessage, response: ServerResponse, notebook: string) {
    const notice = await readNotice(request, response);
    if (!notice) return;
    response.writeHead(204).end();
    const room = notebookRoom(notebook);
    const subjects = notice.link ? [...notice.userIds, LINK_HOLDERS] : notice.userIds;
    accessChanges += 1;
    for (const subject of subjects) accessNotices.set(accessKey(room, subject), accessChanges);
    for (const connection of server.hocuspocus.documents.get(room)?.getConnections() ?? []) {
      if (subjects.includes((connection.context as AccessContext).accessSubject)) connection.webSocket.close();
    }
  }

  async function loadContent(name: string) {
    let response: Awaited<ReturnType<typeof requestDjango>>;
    try {
      response = await requestDjango(endpoint(name, 'content'), { headers: internalHeaders, signal: AbortSignal.timeout(DJANGO_REQUEST_TIMEOUT_MS) });
    } catch {
      throw new CollaborationUnavailable('collaboration.load-failed');
    }
    if (response.status === 404) throw new DocumentDeleted();
    if (response.status === 422) throw refusal(response.body);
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
      fetch: ({ document }) => loadNotebookRoom(document),
      store: async ({ document }) => {
        try {
          await writeState(document);
        } catch (error) {
          // Let Hocuspocus finish unloading; persistence requests still fail rather than
          // acknowledge a SQL commit.
          if (!isTerminal(error)) throw error;
        }
      },
    })],
    async onUpgrade({ request, socket, head }) {
      if (!stopping && request.url === DOCUMENT_LIST_PATH) {
        await openDocumentListSocket(request, socket, head);
        // eslint-disable-next-line no-throw-literal
        throw null;
      }
      if (stopping || request.url !== '/collaboration' || !request.headers.origin) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        // Hocuspocus uses an empty rejection to stop its default handler.
        // eslint-disable-next-line no-throw-literal
        throw null;
      }
    },
    async onAuthenticate({ documentName, requestHeaders, connectionConfig, token }): Promise<AccessContext> {
      if (notebookOf(documentName) === null || (token && !isPossibleLinkKey(token))) {
        throw new Error('collaboration.access-denied');
      }
      const accessChangesSeen = accessChanges;
      const headers = {
        ...internalHeaders,
        Cookie: requestHeaders.get('cookie') ?? '',
        Origin: requestHeaders.get('origin') ?? '',
        ...(token ? { [LINK_KEY_HEADER]: token } : {}),
      };
      let response: Awaited<ReturnType<typeof requestDjango>>;
      try {
        response = await requestDjango(endpoint(documentName, 'authorize'), {
          headers, signal: AbortSignal.timeout(DJANGO_REQUEST_TIMEOUT_MS),
        });
      } catch {
        throw new CollaborationUnavailable();
      }
      if ([403, 404].includes(response.status)) throw new Error('collaboration.access-denied');
      if (!response.ok) throw new CollaborationUnavailable();
      const { userId, canEdit, viaLink } = JSON.parse(response.body.toString()) as {
        userId?: string; canEdit?: boolean; viaLink?: boolean;
      };
      connectionConfig.readOnly = canEdit !== true;
      return { userId, accessSubject: viaLink ? LINK_HOLDERS : userId!, accessChangesSeen };
    },
    // A read-only connection only receives, presence included.
    async beforeHandleAwareness({ connection, states, removedClients }) {
      if (!connection?.readOnly) return;
      states.clear();
      removedClients.clear();
    },
    // Hocuspocus applies messages queued during authorization before `connected`, so a notice
    // that arrived meanwhile is honored here; the client reconnects under its current access.
    async beforeHandleMessage({ connection, context, documentName }) {
      if (!accessChangedSince(documentName, context)) return;
      connection.readOnly = true;
      connection.webSocket.close();
    },
    // A client that missed the save changing it, such as one reconnecting, still learns the state.
    async connected({ connection, context, documentName }) {
      if (accessChangedSince(documentName, context)) {
        connection.webSocket.close();
        return;
      }
      const code = saveRefusals.get(connection.document.name) ?? null;
      connection.sendStateless(encodePersistenceMessage({ type: 'save-refused', code, initial: true }));
    },
    async onStateless({ connection, document, payload }) {
      const message = decodePersistenceMessage(payload);
      if (message?.type === 'confirm-save') {
        // The client has replayed its cache. A restarted hub can confirm it only once that state is durable.
        if (deleted.has(document) || saveRefusals.has(document.name)) return;
        const pending = dirty.get(document);
        if (pending !== undefined) awaitingSaveConfirmation.set(connection, pending);
        else connection.sendStateless(encodePersistenceMessage({ type: 'save-refused', code: null }));
        return;
      }
      if (message?.type !== 'persist') return;
      // A read-only connection only receives, so it has nothing to persist.
      if (connection.readOnly) {
        connection.sendStateless(encodePersistenceMessage({ type: 'persisted', id: message.id }));
        return;
      }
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
      if (userId) notebookEditors.set(document, userId);
    },
    async beforeUnloadDocument({ document }) {
      if (dirty.has(document)) {
        scheduleRetry(document);
        throw new Error('collaboration.store-pending');
      }
    },
    async onRequest({ request, response }) {
      const notice = NOTEBOOK_NOTICE.exec(request.url ?? '');
      const accessNotice = ACCESS_NOTICE.exec(request.url ?? '');
      if (request.url === '/ready' && request.method === 'GET') {
        response.writeHead(stopping ? 503 : 200).end();
      } else if (request.url === '/internal/document-list-changed' && request.method === 'POST') {
        await relayDocumentListNotice(request, response);
      } else if (notice && request.method === 'POST') {
        await takeNotice(request, response, notice[1]!);
      } else if (accessNotice && request.method === 'POST') {
        await takeAccessNotice(request, response, accessNotice[1]!);
      } else response.writeHead(404).end();
      // eslint-disable-next-line no-throw-literal
      throw null;
    },
  });

  return {
    server,
    async stop() {
      stopping = true;
      for (const timer of retries.values()) clearTimeout(timer);
      retries.clear();
      clearInterval(documentListKeepalive);
      for (const listeners of documentListSockets.values()) {
        for (const listener of listeners) listener.terminate();
      }
      const results = await Promise.allSettled([...server.hocuspocus.documents.values()].map(flush));
      if (results.some(result => result.status === 'rejected' && !isTerminal(result.reason))) {
        throw new Error('collaboration.shutdown-store-failed');
      }
      await server.destroy();
    },
  };
}
