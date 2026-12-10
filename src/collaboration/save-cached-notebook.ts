import type { HocuspocusProvider } from '@hocuspocus/provider';
import { requestPersistence } from './persistence-barrier';
import { CollabSession } from './session';

const SAVE_TIMEOUT_MS = 15_000;

export type CachedSaveOutcome = 'saved' | 'failed' | 'unavailable' | { refused: string };

function readiness(session: CollabSession, provider: HocuspocusProvider): 'synced' | 'failed' | 'unavailable' | null {
  const { denial, localPersistenceStatus, synced, hasLocalChanges } = session.snapshot();
  if (denial) return 'unavailable';
  // Without the cache, the session would sync an empty copy and report it saved.
  if (localPersistenceStatus === 'disabled' || localPersistenceStatus === 'error') return 'failed';
  if (localPersistenceStatus !== 'enabled' || !provider.synced) return null;
  // The hub never acknowledges a read-only connection's edits, and its barrier holds none of them.
  if (provider.authorizedScope !== 'read-write') return 'unavailable';
  return synced && !hasLocalChanges ? 'synced' : null;
}

// The session's own teardown drops the listeners.
function whenReady(session: CollabSession, provider: HocuspocusProvider, signal: AbortSignal): Promise<'synced' | 'failed' | 'unavailable'> {
  return new Promise((resolve) => {
    const check = () => {
      const outcome = readiness(session, provider);
      if (outcome) resolve(outcome);
    };
    signal.addEventListener('abort', () => resolve('failed'), { once: true });
    session.subscribe(check);
    // A read-only sync leaves the session's snapshot unchanged, so it doesn't notify.
    provider.on('synced', check);
    check();
  });
}

/**
 * Saves a notebook's cached copy with no editor open: replays the cache to the hub and resolves
 * `saved` only once the hub commits it.
 */
export async function saveCachedNotebook(accountId: string, room: string, signal: AbortSignal): Promise<CachedSaveOutcome> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(SAVE_TIMEOUT_MS)]);
  const session = new CollabSession({ enabled: true, docId: room, room, accountId });
  let refused = null as string | null;
  try {
    session.attach(new Map());
    const provider = session.getProvider() as unknown as HocuspocusProvider;
    // The session starts out showing the refusal the device recorded; only the hub's answer now counts.
    provider.on('save-refusal', (code: string | null) => { refused = code; });
    void provider.connect();
    const ready = await whenReady(session, provider, deadline);
    if (ready !== 'synced') return ready;
    await Promise.race([
      requestPersistence(provider),
      new Promise((_, reject) => { deadline.addEventListener('abort', reject, { once: true }); }),
    ]);
    return 'saved';
  } catch {
    return refused === null ? 'failed' : { refused };
  } finally {
    session.destroy();
  }
}
