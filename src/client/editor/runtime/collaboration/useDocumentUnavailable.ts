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
 * An explicit refusal takes precedence over any local copy. Offline applies when neither the
 * server nor a local copy is reachable.
 */
export type DocumentUnavailable = ConnectionDenial | 'offline';

// An unreachable RemDo server produces the same unusable state as a dead device
// network, so this gates on the collaboration connection alone — not
// navigator.onLine, which reports true whenever a network interface exists.
export function resolveDocumentUnavailable(
  snapshot: DocumentUnavailableSnapshot,
): DocumentUnavailable | null {
  if (!snapshot.enabled) return null;
  if (snapshot.denial !== null) return snapshot.denial;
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
