import { describe, expect, it } from 'vitest';

import type { CollaborationConnectionStatus, LocalPersistenceStatus } from '#collaboration/runtime';
import {
  buildCollaborationIndicator,
  buildCollaborationIndicatorViewModel,
} from '#client/editor/runtime/collaboration/useCollaborationIndicator';

function resolveView({
  enabled = true,
  localPersistenceStatus = 'enabled',
  connectionStatus = 'connected',
  hasLocalChanges = false,
}: {
  enabled?: boolean;
  localPersistenceStatus?: LocalPersistenceStatus;
  connectionStatus?: CollaborationConnectionStatus;
  hasLocalChanges?: boolean;
}) {
  return buildCollaborationIndicatorViewModel({
    enabled,
    localPersistenceStatus,
    connectionStatus,
    hasLocalChanges,
    saveRefusal: null,
    denial: null,
    readOnly: false,
  });
}

function resolveStatus(options: Parameters<typeof resolveView>[0]) {
  return resolveView(options).status;
}

describe('collaboration indicator status mapping', () => {
  it('returns degraded when collaboration is disabled', () => {
    expect(resolveStatus({ enabled: false })).toBe('degraded');
  });

  it('returns healthy only when server is connected and local persistence is enabled', () => {
    expect(resolveStatus({ enabled: true, localPersistenceStatus: 'enabled', connectionStatus: 'connected' })).toBe('healthy');
  });

  it('returns degraded when local persistence is disabled', () => {
    expect(resolveStatus({ enabled: true, localPersistenceStatus: 'disabled', connectionStatus: 'connected' })).toBe('degraded');
  });

  it('reports a failed cache while server synchronization remains connected', () => {
    const view = resolveView({ localPersistenceStatus: 'error', connectionStatus: 'connected' });
    expect(view.localPersistence).toBe('error');
    expect(view.server).toBe('connected');
    expect(view.status).toBe('degraded');
    expect(view.unsaved).toBe(false);
  });

  it('returns degraded while server is connecting', () => {
    expect(resolveStatus({ enabled: true, localPersistenceStatus: 'enabled', connectionStatus: 'connecting' })).toBe('degraded');
  });

  it('returns degraded when server is disconnected', () => {
    expect(resolveStatus({ enabled: true, localPersistenceStatus: 'enabled', connectionStatus: 'disconnected' })).toBe('degraded');
    expect(resolveStatus({ enabled: true, localPersistenceStatus: 'enabled', connectionStatus: 'error' })).toBe('degraded');
  });
});

describe('collaboration indicator save state', () => {
  it('reports nothing unsaved while disconnected with every edit acknowledged', () => {
    // Being offline is not unsaved work; claiming it is trains readers to
    // ignore the one message that means their edits are at risk.
    const view = resolveView({ connectionStatus: 'disconnected', hasLocalChanges: false });

    expect(view.unsaved).toBe(false);
    expect(view.unsavedOffline).toBe(false);
  });

  it('reports unsaved work that cannot reach a disconnected server', () => {
    const view = resolveView({ connectionStatus: 'disconnected', hasLocalChanges: true });

    expect(view.unsaved).toBe(true);
    expect(view.unsavedOffline).toBe(true);
  });

  it('reports unsaved work while the server is still reachable', () => {
    // An edit in flight on a healthy connection is the case a connectivity
    // check misses entirely.
    const view = resolveView({ connectionStatus: 'connected', hasLocalChanges: true });

    expect(view.unsaved).toBe(true);
    expect(view.unsavedOffline).toBe(false);
  });

  it('reports nothing unsaved when collaboration is disabled', () => {
    expect(resolveView({ enabled: false, hasLocalChanges: true }).unsaved).toBe(false);
  });
});

describe('collaboration indicator refusals', () => {
  const snapshot = {
    enabled: true,
    localPersistenceStatus: 'disabled',
    connectionStatus: 'connected',
    hasLocalChanges: false,
    denial: null,
    readOnly: false,
  } as const;

  it.each([
    ['TOO_LARGE', 'Not saved · too large for its file'],
    ['MALFORMED', 'Not saved · its file can\'t hold this outline'],
    ['UNREADABLE', 'Not saved · its file can\'t be read'],
    ['SOMETHING_NEW', 'Not saved'],
  ])('says a save refused as %s left the edits out of the file', (refusal, text) => {
    const indicator = buildCollaborationIndicator({ ...snapshot, saveRefusal: refusal });

    expect(indicator.text).toBe(text);
    expect(indicator.ariaLabel).toContain(text);
    expect(indicator.className).toContain('collab-status--interrupted');
  });

  it('says a document whose file can\'t load can\'t open', () => {
    expect(buildCollaborationIndicator({ ...snapshot, connectionStatus: 'error', saveRefusal: null, denial: 'load-refused' }).text)
      .toBe('Can\'t open · its file can\'t be loaded');
  });

  it('says a document whose saved state RemDo can\'t read can\'t open', () => {
    expect(buildCollaborationIndicator({ ...snapshot, connectionStatus: 'error', saveRefusal: null, denial: 'state-refused' }).text)
      .toBe('Can\'t open · RemDo can\'t read this outline');
  });

  it('says edits from before the connection became read-only are not saved', () => {
    const indicator = buildCollaborationIndicator({ ...snapshot, saveRefusal: null, hasLocalChanges: true, readOnly: true });

    expect(indicator.text).toBe('Not saved · you can only view this notebook');
    expect(indicator.ariaLabel).toContain('Not saved · you can only view this notebook');
    expect(indicator.className).toContain('collab-status--interrupted');
  });

  it('says nothing of a refusal once a save succeeds', () => {
    const indicator = buildCollaborationIndicator({ ...snapshot, saveRefusal: null });

    expect(indicator.text).toBeUndefined();
    expect(indicator.ariaLabel).toContain('Saved to server');
  });
});
