import { useCollaborationStatus } from './CollaborationProvider';
import type { CollaborationConnectionStatus, ConnectionDenial } from '#collaboration/runtime';

interface DocumentUnavailableSnapshot {
  enabled: boolean;
  hydrated: boolean;
  localCacheHydrated: boolean;
  connectionStatus: CollaborationConnectionStatus;
  denial: ConnectionDenial | null;
}

/**
 * Why a document can't be shown: its file or its room's state refused to load, even over a local
 * copy, this tab couldn't apply its shared state, or no server or local copy is reachable.
 */
export type DocumentUnavailable = 'load-refused' | 'state-refused' | 'sync-failed' | 'offline';

// An unreachable RemDo server produces the same unusable state as a dead device
// network, so this gates on the collaboration connection alone — not
// navigator.onLine, which reports true whenever a network interface exists.
export function resolveDocumentUnavailable(
  snapshot: DocumentUnavailableSnapshot,
): DocumentUnavailable | null {
  if (!snapshot.enabled) return null;
  if (snapshot.denial !== null && snapshot.denial !== 'access') return snapshot.denial;
  const disconnected = snapshot.connectionStatus === 'disconnected' || snapshot.connectionStatus === 'error';
  return snapshot.hydrated || snapshot.localCacheHydrated || !disconnected ? null : 'offline';
}

export function useDocumentUnavailable(): DocumentUnavailable | null {
  const { enabled, hydrated, localCacheHydrated, connectionStatus, denial } = useCollaborationStatus();

  return resolveDocumentUnavailable({
    enabled,
    hydrated,
    localCacheHydrated,
    connectionStatus,
    denial,
  });
}
