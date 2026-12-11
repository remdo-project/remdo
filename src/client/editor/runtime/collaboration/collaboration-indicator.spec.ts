import { describe, expect, it } from 'vitest';
import { buildCollaborationIndicator } from './useCollaborationIndicator';

const saved = {
  enabled: true, connectionStatus: 'connected', localPersistenceStatus: 'enabled',
  synced: true, hasLocalChanges: false, denial: null, saveRefusal: null, readOnly: false,
} as const;

describe('notebook save feedback', () => {
  it('keeps acknowledgement and in-flight writes quiet until pending edits cannot reach the server', () => {
    expect(buildCollaborationIndicator(saved)).toMatchObject({ label: 'Up to date', tone: 'success' });
    const sending = { ...saved, hasLocalChanges: true };
    expect(buildCollaborationIndicator(sending)).toMatchObject({ tone: 'info', label: 'Saving…' });
    expect(buildCollaborationIndicator({ ...saved, connectionStatus: 'disconnected' }).notice).toBeUndefined();
    expect(buildCollaborationIndicator({ ...sending, connectionStatus: 'disconnected' }).notice).toBe('Waiting to sync');
    expect(buildCollaborationIndicator(sending, true).notice).toBe('Waiting to sync');
    expect(buildCollaborationIndicator(saved, true).notice).toBeUndefined();
  });

  it.each(['disabled', 'error'] as const)('calls out a sole copy when local persistence is %s', (localPersistenceStatus) => {
    const offline = { ...saved, localPersistenceStatus, connectionStatus: 'disconnected' as const };
    const acknowledged = buildCollaborationIndicator({ ...saved, localPersistenceStatus });
    expect(acknowledged).toMatchObject({ tone: 'warning', iconOnly: true });
    expect(acknowledged.notice).toBeUndefined();
    expect(acknowledged.detail).toContain('synced to the server');
    const sending = buildCollaborationIndicator({ ...saved, localPersistenceStatus, synced: false, hasLocalChanges: true });
    expect(sending.detail).not.toContain('synced to the server');
    expect(sending.notice).toBeUndefined();
    expect(buildCollaborationIndicator(offline)).toMatchObject({ tone: 'warning', iconOnly: true });
    expect(buildCollaborationIndicator(offline).notice).toBeUndefined();
    expect(buildCollaborationIndicator({ ...offline, hasLocalChanges: true })).toMatchObject({
      label: 'Keep this tab open', urgent: true, tone: 'error',
    });
  });

  it.each([
    ['TOO_LARGE', 'Reduce'], ['MALFORMED', 'represent'], ['UNREADABLE', 'existing notebook file'],
    ['UNREADABLE_STATE', 'stored outline'], ['UNKNOWN', 'refused'],
  ])('keeps a file refusal visible even after transport acknowledgment (%s)', (saveRefusal, reason) => {
    const indicator = buildCollaborationIndicator({ ...saved, saveRefusal });
    expect(indicator.tone).toBe('error');
    expect(indicator.notice).toBeTruthy();
    expect(indicator.detail).toContain(reason);
  });

  it('explains pending edits when edit access is lost', () => {
    expect(buildCollaborationIndicator({ ...saved, hasLocalChanges: true, readOnly: true }).notice).toMatch(/edit access/u);
    expect(buildCollaborationIndicator({ ...saved, readOnly: true }).notice).toBeUndefined();
  });

  it.each(['load-refused', 'state-refused', 'sync-failed'] as const)('leaves the blocking explanation for %s in the document body', (denial) => {
    const indicator = buildCollaborationIndicator({ ...saved, denial });
    expect(indicator.tone).toBe('error');
    expect(indicator.notice).toBeUndefined();
  });

  it('does not present disabled collaboration as a successful save', () => {
    expect(buildCollaborationIndicator({ ...saved, enabled: false }).label).toBe('Sync off');
  });
});
