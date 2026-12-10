import { IconCloudCheck, IconCloudX } from '@tabler/icons-react';
import type { IconComponent } from '#client/ui/Icon';
import type { StatusDescriptor } from '#client/editor/foundation/status-descriptor';
import { useCollaborationStatus } from './CollaborationProvider';
import type { CollaborationConnectionStatus, ConnectionDenial, LocalPersistenceStatus } from '#collaboration/runtime';

type StatusKey = 'healthy' | 'degraded';
type ServerState = 'connected' | 'connecting' | 'disconnected' | 'disabled';
interface IndicatorViewModel {
  localPersistence: LocalPersistenceStatus;
  server: ServerState;
  status: StatusKey;
  /** Edits exist that the server has not acknowledged. */
  unsaved: boolean;
  /** Those edits cannot reach the server until it is reachable again. */
  unsavedOffline: boolean;
  /** Why the file holds none of the edits: a refused load or save. */
  refusal: string | null;
}

interface CollaborationStatusSnapshot {
  enabled: boolean;
  localPersistenceStatus: LocalPersistenceStatus;
  connectionStatus: CollaborationConnectionStatus;
  /** Edits the server has not acknowledged; a disconnect alone does not set it. */
  hasLocalChanges: boolean;
  saveRefusal: string | null;
  denial: ConnectionDenial | null;
  readOnly: boolean;
}

const SAVE_REFUSALS: Partial<Record<string, string>> = {
  TOO_LARGE: 'Not saved · too large for its file',
  MALFORMED: 'Not saved · its file can\'t hold this outline',
  UNREADABLE: 'Not saved · its file can\'t be read',
  UNREADABLE_STATE: 'Not saved · RemDo can\'t read this outline',
};

export function saveRefusalLabel(code: string): string {
  return SAVE_REFUSALS[code] ?? 'Not saved';
}

const DENIAL_REFUSALS: Partial<Record<ConnectionDenial, string>> = {
  'load-refused': 'Can\'t open · its file can\'t be loaded',
  'state-refused': 'Can\'t open · RemDo can\'t read this outline',
  'sync-failed': 'Stopped · reload to open it again',
};

const STATUS_CONFIG: Record<StatusKey, { icon: IconComponent }> = {
  healthy: { icon: IconCloudCheck },
  degraded: { icon: IconCloudX },
};

function resolveServerState({ enabled, connectionStatus }: CollaborationStatusSnapshot): ServerState {
  if (!enabled) {
    return 'disabled';
  }
  if (connectionStatus === 'connected') {
    return 'connected';
  }
  if (connectionStatus === 'disconnected' || connectionStatus === 'error') {
    return 'disconnected';
  }
  return 'connecting';
}

export function buildCollaborationIndicatorViewModel(snapshot: CollaborationStatusSnapshot): IndicatorViewModel {
  const localPersistence = snapshot.enabled ? snapshot.localPersistenceStatus : 'disabled';
  const server = resolveServerState(snapshot);
  // A disconnect alone is not unsaved work: the question a reader is asking is
  // whether their edits are safe, not whether a socket is open.
  const unsaved = snapshot.enabled && snapshot.hasLocalChanges;
  return {
    localPersistence,
    server,
    status: localPersistence === 'enabled' && server === 'connected' ? 'healthy' : 'degraded',
    unsaved,
    unsavedOffline: unsaved && server === 'disconnected',
    refusal: (snapshot.denial && DENIAL_REFUSALS[snapshot.denial])
      ?? (snapshot.saveRefusal === null ? null : saveRefusalLabel(snapshot.saveRefusal))
      ?? (unsaved && snapshot.readOnly ? 'Not saved · you can only view this notebook' : null),
  };
}

function describeSaveState(view: IndicatorViewModel): string {
  if (view.refusal !== null) {
    return view.refusal;
  }
  if (view.unsavedOffline) {
    return 'Unsaved changes, waiting to reconnect';
  }
  return view.unsaved ? 'Saving' : 'Saved to server';
}

function buildStatusTitle(view: IndicatorViewModel): string {
  return `Status\n${describeSaveState(view)}\nLocal persistence: ${view.localPersistence}\nServer: ${view.server}`;
}

function buildAriaLabel(view: IndicatorViewModel): string {
  return `Status. ${describeSaveState(view)}. Local persistence ${view.localPersistence}. Server ${view.server}.`;
}

function describeInterruption(view: IndicatorViewModel): string | undefined {
  if (view.refusal !== null) {
    return view.refusal;
  }
  if (view.localPersistence === 'error') {
    return view.unsavedOffline ? 'Unsaved · offline copy unavailable' : 'Offline copy unavailable';
  }
  return view.unsavedOffline ? 'Unsaved · syncs when reconnected' : undefined;
}

export function buildCollaborationIndicator(snapshot: CollaborationStatusSnapshot): StatusDescriptor {
  const view = buildCollaborationIndicatorViewModel(snapshot);
  const { icon } = STATUS_CONFIG[view.status];
  const text = describeInterruption(view);
  const classNames = [
    'collab-status',
    `collab-status--${view.status}`,
    text !== undefined && 'collab-status--interrupted',
  ].filter(Boolean).join(' ');

  return {
    key: 'collab',
    visible: true,
    icon,
    ariaLabel: buildAriaLabel(view),
    title: buildStatusTitle(view),
    text,
    className: classNames,
  };
}

export function useCollaborationIndicator(): StatusDescriptor {
  const { enabled, connectionStatus, hasLocalChanges, localPersistenceStatus, saveRefusal, denial, readOnly } = useCollaborationStatus();
  return buildCollaborationIndicator({ enabled, localPersistenceStatus, connectionStatus, hasLocalChanges, saveRefusal, denial, readOnly });
}
