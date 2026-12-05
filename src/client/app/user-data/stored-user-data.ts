import { QueryClient } from '@tanstack/react-query';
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
      await client.cancelQueries({ queryKey: NOTES_QUERY_KEY });
      await client.invalidateQueries({ queryKey: NOTES_QUERY_KEY });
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
    watchDocumentList,
    dispose: () => {
      // QueryClient cancels reads. Writes have a separate lifetime because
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
