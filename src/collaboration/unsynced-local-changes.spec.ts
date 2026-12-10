import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearUnsyncedLocalChanges,
  currentTab,
  forgetSavedRoom,
  isDocumentUnsynced,
  liveTabs,
  markDocumentSynced,
  markDocumentUnsynced,
  readLocalRisk,
  recordSaveRefusal,
} from '#collaboration/unsynced-local-changes';

describe('local risk record', () => {
  beforeEach(() => {
    clearUnsyncedLocalChanges();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('records each account\'s unacknowledged rooms for this tab until it acknowledges them', () => {
    markDocumentUnsynced('owner', 'notebook:a');
    markDocumentUnsynced('owner', 'notebook:b');

    markDocumentSynced('owner', 'notebook:a');

    expect(readLocalRisk()).toEqual([{ kind: 'unsynced', account: 'owner', room: 'notebook:b', tab: currentTab() }]);
    expect(isDocumentUnsynced('owner', 'notebook:b')).toBe(true);
    expect(isDocumentUnsynced('other', 'notebook:b')).toBe(false);
  });

  it('does not let one tab\'s acknowledgement drop another tab\'s mark', () => {
    localStorage.setItem('remdo-unsynced:owner:notebook%3Aa:other-tab', '1');
    markDocumentUnsynced('owner', 'notebook:a');

    markDocumentSynced('owner', 'notebook:a');

    expect(isDocumentUnsynced('owner', 'notebook:a')).toBe(true);
  });

  it('counts a mark it can\'t read as another account\'s', () => {
    localStorage.setItem('remdo-unsynced:notebook%3Aa:old-tab', '1');

    expect(readLocalRisk()).toEqual([expect.objectContaining({ kind: 'unsynced', account: null })]);
  });

  it('forgets a saved room\'s marks from this tab and closed tabs, keeping open tabs\' and the refusal\'s', () => {
    markDocumentUnsynced('owner', 'notebook:a');
    localStorage.setItem('remdo-unsynced:owner:notebook%3Aa:closed', '1');
    localStorage.setItem('remdo-unsynced:owner:notebook%3Aa:open', '1');
    localStorage.setItem('remdo-unsynced:other:notebook%3Aa:closed', '1');
    recordSaveRefusal('owner', 'notebook:a', 'TOO_LARGE');

    forgetSavedRoom('owner', 'notebook:a', tab => tab === 'closed');

    expect(readLocalRisk()).toEqual([
      { kind: 'unsynced', account: 'other', room: 'notebook:a', tab: 'closed' },
      { kind: 'unsynced', account: 'owner', room: 'notebook:a', tab: 'open' },
    ]);
  });

  it('can\'t tell which tabs are open without Web Locks', async () => {
    const { locks: _locks, ...insecure } = navigator;
    vi.stubGlobal('navigator', insecure);

    expect(await liveTabs()).toBeNull();
  });

  it('reports the tabs holding their lock', async () => {
    const query = vi.fn(async () => ({ held: [{ name: 'remdo-tab:a' }, { name: 'other-lock' }] }));
    vi.stubGlobal('navigator', { ...navigator, locks: { query } });

    expect(await liveTabs()).toEqual(new Set(['a']));
  });
});
