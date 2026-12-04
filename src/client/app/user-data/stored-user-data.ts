import { hashKey, QueryClient, queryOptions } from '@tanstack/react-query';
import { createUserDataRootNote, NoteUnavailableError } from '#note-sdk';
import type { CollectionSource, UserDocument } from '#note-sdk';
import { DOCUMENT_TITLE_MAX_LENGTH } from '#domain/documents/user-data';
import { api, requireData } from '#platform/http/api-client';
import { DOCUMENT_LIST_CHANGED, DOCUMENT_LIST_PATH, DOCUMENT_LIST_SILENCE_LIMIT_MS } from '#platform/net/document-list-socket';
import { hasRememberedSession } from '#client/app/session/client';
import { isLikelyFetchUnavailableError } from '#client/browser/fetch-unavailable';
import { currentUserBootstrapQuery, getCachedCurrentUserBootstrap } from './current-user-bootstrap';
import { readStoredWorkspaceList, writeStoredWorkspaceList } from './current-user-bootstrap-storage';

/** The root of every notes query, which the account's change notice rereads. */
export const NOTES_QUERY_KEY = ['notes'] as const;
const MIN_REOPEN_DELAY_MS = 1000;
// An agent's note tools change one note per call, so its notices arrive in bursts.
const REREAD_DELAY_MS = 150;
const MAX_REOPEN_DELAY_MS = 60_000;

/** Retrying can't help a read that can't reach the server when nothing stored stands in for it. */
export class NothingStoredError extends Error {}

/**
 * The workspace list `accept` takes from storage, standing in for a read that `error` failed, as the
 * bootstrap's offline fallback does; otherwise throws.
 */
export function storedWorkspaceList<T>(userId: string, error: unknown, accept: (stored: unknown) => T | null): T {
  if (!isLikelyFetchUnavailableError(error) || !hasRememberedSession()) throw error;
  const stored = accept(readStoredWorkspaceList(userId));
  if (stored === null) throw navigator.onLine ? error : new NothingStoredError('No workspace list is stored for offline use.', { cause: error });
  return stored;
}

/**
 * A session the server refuses ends without ending the runtime, and another tab may sign in as
 * someone else, so a read landing after either stores nothing.
 */
export function storeWorkspaceList(userId: string, list: unknown): void {
  const signedIn = getCachedCurrentUserBootstrap()?.userId ?? userId;
  if (hasRememberedSession() && signedIn === userId) writeStoredWorkspaceList(userId, list);
}

// A route decides from the workspace list, so it mustn't wait out retries that can't succeed.
const retry = (failures: number, error: unknown) => failures < 3 && !(error instanceof NothingStoredError);

export function createUserDataRuntime(userId: string, client = new QueryClient({ defaultOptions: { queries: { retry } } })) {
  const lifetime = new AbortController();
  const bootstrapQuery = currentUserBootstrapQuery(userId);
  const documentsQuery = queryOptions({
    queryKey: [globalThis.location.origin, userId, 'documents'],
    queryFn: async ({ signal }): Promise<UserDocument[]> => {
      signal.throwIfAborted();
      return requireData(await api.GET('/api/documents', { signal }));
    },
  });
  const documentsQueryHash = hashKey(documentsQuery.queryKey);
  const documents: CollectionSource<UserDocument> = {
    getChildren: readDocuments,
    getById: (id) => documents.getChildren().find((document) => document.id === id) ?? null,
    subscribe: (listener) => client.getQueryCache().subscribe((event) => {
      if (event.query.queryHash === documentsQueryHash && (event.type === 'removed'
        || (event.type === 'updated' && (event.action.type === 'success' || event.action.type === 'error')))) {
        listener();
      }
    }),
  };
  const createDocumentOptions = {
    mutationKey: [globalThis.location.origin, userId, 'create-document'],
    // Document creation has no durable offline-intent contract. Report a failed
    // request immediately instead of queuing a creation for reconnect.
    networkMode: 'always' as const,
    mutationFn: async (title: string): Promise<UserDocument> => {
      lifetime.signal.throwIfAborted();
      const created = requireData(await api.POST('/api/documents', { body: { title }, signal: lifetime.signal }));
      lifetime.signal.throwIfAborted();
      return created;
    },
    onSuccess: async (created: UserDocument) => {
      // An earlier listing cannot overwrite this successful creation. A later
      // refresh failure leaves the committed result available to the caller.
      await client.cancelQueries({ queryKey: documentsQuery.queryKey });
      lifetime.signal.throwIfAborted();
      client.setQueryData(documentsQuery.queryKey, (items = []) => [
        ...items.filter((document) => document.id !== created.id), created,
      ]);
      void client.invalidateQueries({ queryKey: documentsQuery.queryKey });
    },
  };
  const renameDocumentOptions = {
    mutationKey: [globalThis.location.origin, userId, 'rename-document'],
    // A rename is an explicit submission with a retryable dialog, so a failed
    // request is reported instead of queued for reconnect.
    networkMode: 'always' as const,
    mutationFn: async ({ documentId, title }: { documentId: string; title: string }) => {
      lifetime.signal.throwIfAborted();
      const result = await api.PUT('/api/documents/{document_id}', {
        params: { path: { document_id: documentId } }, body: { title }, signal: lifetime.signal,
      });
      lifetime.signal.throwIfAborted();
      if (result.response.status === 404) {
        throw new Error('This document is no longer available.');
      }
      if (result.response.status === 400) {
        // A rejected name is corrected in the dialog, so name the limit the
        // caller can act on rather than inviting an identical retry.
        throw new Error(title.length > DOCUMENT_TITLE_MAX_LENGTH
          ? `Use a shorter name, up to ${DOCUMENT_TITLE_MAX_LENGTH} characters.`
          : 'That name was rejected. Try a different one.');
      }
      if (!result.response.ok) {
        throw new Error('Could not rename the document. Please retry.');
      }
      return requireData(result);
    },
    onSuccess: async (renamed: { id: string; title: string }) => {
      await client.cancelQueries({ queryKey: documentsQuery.queryKey });
      lifetime.signal.throwIfAborted();
      client.setQueryData(documentsQuery.queryKey, (items = []) => items.map((document) => (
        document.id === renamed.id ? { ...document, title: renamed.title } : document
      )));
      void client.invalidateQueries({ queryKey: documentsQuery.queryKey });
    },
  };
  const deleteDocumentOptions = {
    mutationKey: [globalThis.location.origin, userId, 'delete-document'],
    networkMode: 'always' as const,
    mutationFn: async (documentId: string): Promise<void> => {
      lifetime.signal.throwIfAborted();
      const result = await api.DELETE('/api/documents/{document_id}', {
        params: { path: { document_id: documentId } }, signal: lifetime.signal,
      });
      lifetime.signal.throwIfAborted();
      // A document that is already gone satisfies the request.
      if (result.response.ok || result.response.status === 404) return;
      throw new Error('Could not delete the document. Please retry.');
    },
    onSuccess: async (_: void, deletedId: string) => {
      await client.cancelQueries({ queryKey: documentsQuery.queryKey });
      lifetime.signal.throwIfAborted();
      client.setQueryData(documentsQuery.queryKey, (items = []) => items.filter((document) => document.id !== deletedId));
      void client.invalidateQueries({ queryKey: documentsQuery.queryKey });
    },
  };
  const userData = createUserDataRootNote(documents, {
    createDocument: (title) => client.getMutationCache().build(client, createDocumentOptions).execute(title),
    renameDocument: (documentId, title) => client.getMutationCache().build(client, renameDocumentOptions).execute({ documentId, title }),
    deleteDocument: (documentId) => client.getMutationCache().build(client, deleteDocumentOptions).execute(documentId),
  });

  function readDocuments(): readonly UserDocument[] {
    const items = client.getQueryData(documentsQuery.queryKey);
    if (items === undefined) throw new NoteUnavailableError(userData.documents.getId());
    return items;
  }

  function watchDocumentList(): () => void {
    const url = new URL(DOCUMENT_LIST_PATH, location.origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    let socket: WebSocket;
    let stopped = false;
    let reopenTimer: ReturnType<typeof setTimeout> | undefined;
    let silenceTimer: ReturnType<typeof setTimeout> | undefined;
    let reopenDelay = MIN_REOPEN_DELAY_MS;
    let rereadTimer: ReturnType<typeof setTimeout> | undefined;
    let rereading = false;
    let rereadAgain = false;
    // A listing already in flight may predate the change; TanStack reuses rather
    // than restarts one that has no data yet.
    const rereadNow = async () => {
      rereading = true;
      await Promise.all([documentsQuery.queryKey, NOTES_QUERY_KEY].map(async (queryKey) => {
        await client.cancelQueries({ queryKey });
        await client.invalidateQueries({ queryKey });
      }));
      rereading = false;
      if (rereadAgain && !stopped) {
        rereadAgain = false;
        void rereadNow();
      }
    };
    // Notices join a pending reread, and those arriving during one start a single next one,
    // so a steady stream never cancels a reread before it lands.
    const reread = () => {
      if (rereading) rereadAgain = true;
      else rereadTimer ??= setTimeout(() => {
        rereadTimer = undefined;
        void rereadNow();
      }, REREAD_DELAY_MS);
    };
    const open = () => {
      const opened = new WebSocket(url);
      socket = opened;
      let retired = false;
      const reopen = () => {
        if (stopped || retired) return;
        retired = true;
        clearTimeout(silenceTimer);
        reopenTimer = setTimeout(open, reopenDelay);
        reopenDelay = Math.min(reopenDelay * 2, MAX_REOPEN_DELAY_MS);
      };
      // A silently dropped connection may not report its close until long after,
      // so reconnecting does not wait for it.
      const expectMessage = () => {
        clearTimeout(silenceTimer);
        silenceTimer = setTimeout(() => {
          reopen();
          opened.close();
        }, DOCUMENT_LIST_SILENCE_LIMIT_MS);
      };
      opened.addEventListener('open', () => {
        if (stopped) {
          opened.close();
          return;
        }
        reopenDelay = MIN_REOPEN_DELAY_MS;
        expectMessage();
        // Changes made while disconnected send no notice.
        reread();
      });
      opened.addEventListener('message', (event: MessageEvent<string>) => {
        expectMessage();
        if (event.data === DOCUMENT_LIST_CHANGED) reread();
      });
      opened.addEventListener('close', reopen);
    };
    const stop = () => {
      stopped = true;
      clearTimeout(reopenTimer);
      clearTimeout(rereadTimer);
      clearTimeout(silenceTimer);
      // Closing a connecting socket logs a browser warning; its open handler closes it instead.
      if (socket.readyState !== WebSocket.CONNECTING) socket.close();
      lifetime.signal.removeEventListener('abort', stop);
    };
    lifetime.signal.addEventListener('abort', stop);
    open();
    return stop;
  }

  return {
    userId,
    client,
    /** Aborts when the account's session ends, so late writes stay out of the next account's cache. */
    lifetime: lifetime.signal,
    bootstrapQuery,
    documentsQuery,
    userData,
    watchDocumentList,
    dispose: () => {
      // QueryClient cancels reads. Mutations have a separate lifetime because
      // TanStack Query intentionally does not cancel server-side mutations.
      lifetime.abort();
      client.clear();
    },
  };
}

export type UserDataRuntime = ReturnType<typeof createUserDataRuntime>;
let activeRuntime: UserDataRuntime | null = null;

export function getUserDataRuntime(userId: string): UserDataRuntime {
  if (activeRuntime?.userId !== userId) {
    resetUserDataRuntime();
    activeRuntime = createUserDataRuntime(userId);
  }
  return activeRuntime;
}

export function resetUserDataRuntime(): void {
  activeRuntime?.dispose();
  activeRuntime = null;
}
