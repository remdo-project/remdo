import { IconAlertTriangle, IconCloudCheck, IconCloudOff, IconCloudUpload, IconCloudX } from '@tabler/icons-react';
import { useState } from 'react';
import { useCollaborationStatus } from './CollaborationProvider';
import type { ConnectionDenial } from '#collaboration/runtime';

type Snapshot = Pick<ReturnType<typeof useCollaborationStatus>, 'enabled' | 'localPersistenceStatus' | 'connectionStatus' | 'synced' | 'hasLocalChanges' | 'saveRefusal' | 'denial' | 'readOnly'>;
type Tone = 'success' | 'info' | 'warning' | 'error';

interface SaveState {
  tone: Tone;
  label: string;
  detail: string;
  notice?: string;
  urgent?: boolean;
  iconOnly?: boolean;
}

const SAVE_REFUSALS: Partial<Record<string, { label: string; detail: string }>> = {
  TOO_LARGE: { label: 'too large for its file', detail: 'Reduce the notebook’s size so it can be saved.' },
  MALFORMED: { label: "its file can't hold this outline", detail: 'The file format can’t represent this outline.' },
  UNREADABLE: { label: "its file can't be read", detail: 'RemDo can’t read the existing notebook file.' },
  UNREADABLE_STATE: { label: "RemDo can't read this outline", detail: 'RemDo can’t read the stored outline.' },
};

export function saveRefusalLabel(code: string): string {
  const reason = SAVE_REFUSALS[code];
  return reason ? `Not saved · ${reason.label}` : 'Not saved';
}

const DENIAL_REFUSALS: Partial<Record<ConnectionDenial, string>> = {
  'load-refused': 'Can\'t open · its file can\'t be loaded',
  'state-refused': 'Can\'t open · RemDo can\'t read this outline',
  'sync-failed': 'Stopped · reload to open it again',
};

function describeState(snapshot: Snapshot, interrupted: boolean): SaveState {
  const { enabled, connectionStatus, hasLocalChanges, localPersistenceStatus, saveRefusal, denial, readOnly } = snapshot;
  const connected = connectionStatus === 'connected';
  const unavailableCache = localPersistenceStatus === 'error' || localPersistenceStatus === 'disabled';
  if (!enabled) return { tone: 'info', label: 'Sync off', detail: 'Collaboration is disabled.' };
  if (denial && DENIAL_REFUSALS[denial]) return { tone: 'error', label: 'Sync stopped', detail: DENIAL_REFUSALS[denial] };
  const onlyCopy = hasLocalChanges && interrupted && unavailableCache;
  const refusal = saveRefusal === null ? null : SAVE_REFUSALS[saveRefusal]?.detail ?? 'The server refused the save.';
  if (onlyCopy) return {
    tone: 'error', label: 'Keep this tab open', notice: 'Keep this tab open', urgent: true,
    detail: [refusal, 'Closing this tab could lose changes. This device has no up-to-date offline copy.'].filter(Boolean).join(' '),
  };
  if (refusal) return { tone: 'error', label: 'Changes not saved', notice: 'Changes weren’t saved to the file', detail: refusal };
  if (hasLocalChanges && readOnly) return {
    tone: 'error', label: 'Edit access needed', notice: 'Changes are waiting for edit access', detail: 'You can only view this notebook. Your pending edits can sync if edit access returns.',
  };
  if (hasLocalChanges && interrupted) return {
    tone: 'warning', label: 'Waiting to sync', notice: 'Waiting to sync', detail: 'You can keep editing. Your changes will be sent when the connection returns.',
  };
  if (unavailableCache) {
    const offlineDetail = 'Offline access is unavailable on this device.';
    return {
      tone: 'warning', label: 'Offline access unavailable', iconOnly: true,
      detail: connected && snapshot.synced && !hasLocalChanges
        ? `${offlineDetail} Your changes are synced to the server.`
        : offlineDetail,
    };
  }
  if (!connected) return { tone: 'warning', label: 'Waiting for connection', detail: 'No edits are waiting to be sent.' };
  if (hasLocalChanges) return { tone: 'info', label: 'Saving…', detail: 'Sending changes to the server.' };
  return { tone: 'success', label: 'Up to date', detail: 'The server has acknowledged your edits.' };
}

export function buildCollaborationIndicator(snapshot: Snapshot, interrupted = false) {
  const offline = snapshot.connectionStatus === 'disconnected' || snapshot.connectionStatus === 'error';
  const state = describeState(snapshot, interrupted || offline);
  const icons = { success: IconCloudCheck, info: IconCloudUpload, warning: IconCloudOff, error: IconCloudX };
  return {
    ...state,
    icon: state.urgent ? IconAlertTriangle : icons[state.tone],
    ariaLabel: `Notebook status. ${state.label}`,
  };
}

export function useCollaborationIndicator() {
  const snapshot = useCollaborationStatus();
  const [wasInterrupted, setWasInterrupted] = useState(false);
  const interrupted = snapshot.hasLocalChanges && (wasInterrupted || snapshot.connectionStatus !== 'connected');
  if (wasInterrupted !== interrupted) setWasInterrupted(interrupted);
  return buildCollaborationIndicator(snapshot, interrupted);
}
