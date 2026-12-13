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
  TOO_LARGE: { label: 'too large to save', detail: 'This notebook is too large to save. Remove some notes.' },
  MALFORMED: { label: 'its file can’t hold this outline', detail: 'The notebook file can’t hold this outline.' },
  UNREADABLE: { label: 'RemDo can’t read its file', detail: 'RemDo can’t read this notebook’s file.' },
  UNREADABLE_STATE: { label: 'this version of RemDo can’t read it', detail: 'This version of RemDo can’t read this notebook.' },
};

export function saveRefusalLabel(code: string): string {
  const reason = SAVE_REFUSALS[code];
  return reason ? `Not saved · ${reason.label}` : 'Not saved';
}

const DENIALS: Partial<Record<ConnectionDenial, { label: string; detail: string }>> = {
  'load-refused': { label: 'Can’t open', detail: 'RemDo can’t load this notebook’s file.' },
  'state-refused': { label: 'Can’t open', detail: 'This version of RemDo can’t read this notebook.' },
  'sync-failed': { label: 'Reload needed', detail: 'This tab stopped receiving changes. Reload the page.' },
};

function describeState(snapshot: Snapshot, interrupted: boolean): SaveState {
  const { enabled, connectionStatus, hasLocalChanges, localPersistenceStatus, saveRefusal, denial, readOnly } = snapshot;
  const connected = connectionStatus === 'connected';
  const unavailableCache = localPersistenceStatus === 'error' || localPersistenceStatus === 'disabled';
  if (!enabled) return { tone: 'info', label: 'Sync off', detail: 'Collaboration is disabled.' };
  const denied = denial && DENIALS[denial];
  if (denied) return { tone: 'error', ...denied };
  const onlyCopy = hasLocalChanges && interrupted && unavailableCache;
  const refusal = saveRefusal === null ? null : SAVE_REFUSALS[saveRefusal]?.detail ?? 'RemDo couldn’t save your changes.';
  if (onlyCopy) return {
    tone: 'error', label: 'Keep this tab open', notice: 'Keep this tab open', urgent: true,
    detail: [refusal, 'Your latest changes exist only in this tab.'].filter(Boolean).join(' '),
  };
  if (refusal) return { tone: 'error', label: 'Not saved', notice: 'Changes aren’t saved', detail: refusal };
  if (hasLocalChanges && readOnly) return {
    tone: 'error', label: 'Edit access needed', notice: 'You can only view this notebook', detail: 'Your recent changes save if you get edit access back.',
  };
  if (hasLocalChanges && interrupted) return {
    tone: 'warning', label: 'Not saved yet', notice: 'Not saved yet', detail: 'Your changes save when the connection returns.',
  };
  if (unavailableCache) {
    const offlineDetail = 'This notebook won’t open offline on this device.';
    return {
      tone: 'warning', label: 'Not available offline', iconOnly: true,
      detail: connected && snapshot.synced && !hasLocalChanges
        ? `Changes are saved. ${offlineDetail}`
        : offlineDetail,
    };
  }
  if (!connected) return { tone: 'warning', label: connectionStatus === 'connecting' ? 'Connecting…' : 'Offline', detail: 'All changes are saved.' };
  if (hasLocalChanges) return { tone: 'info', label: 'Saving…', detail: 'Saving your latest changes.' };
  return { tone: 'success', label: 'Saved', detail: 'All changes are saved.' };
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
