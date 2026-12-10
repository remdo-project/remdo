import { describe, expect, it } from 'vitest';
import { resolveDocumentUnavailable } from '#client/editor/runtime/collaboration/useDocumentUnavailable';

describe('document unavailable resolution', () => {
  const base = {
    enabled: true,
    hydrated: false,
    localCacheHydrated: false,
    connectionStatus: 'disconnected' as const,
    denial: null,
  };

  it('reports offline when collaboration is enabled, disconnected, and no local cache exists', () => {
    expect(resolveDocumentUnavailable(base)).toBe('offline');
  });

  it('treats a server-unreachable error the same as a disconnect', () => {
    // An unreachable RemDo server produces the same unusable state as a dead
    // device network, so gating is on the collaboration connection alone.
    expect(resolveDocumentUnavailable({ ...base, connectionStatus: 'error' })).toBe('offline');
  });

  it('reports nothing while still connecting', () => {
    expect(resolveDocumentUnavailable({ ...base, connectionStatus: 'connecting' })).toBeNull();
  });

  it('reports nothing when local cache has hydrated', () => {
    expect(resolveDocumentUnavailable({ ...base, localCacheHydrated: true })).toBeNull();
  });

  it('reports nothing after hydration', () => {
    expect(resolveDocumentUnavailable({ ...base, hydrated: true })).toBeNull();
  });

  it('reports nothing when collaboration is disabled', () => {
    expect(resolveDocumentUnavailable({ ...base, enabled: false })).toBeNull();
  });

  it('reports an access denial whether or not a local copy is available', () => {
    const refused = { ...base, connectionStatus: 'error', denial: 'access' } as const;
    expect(resolveDocumentUnavailable(refused)).toBe('access');
    expect(resolveDocumentUnavailable({ ...refused, localCacheHydrated: true })).toBe('access');
  });

  it('reports a document whose file the hub refused to load', () => {
    expect(resolveDocumentUnavailable({ ...base, connectionStatus: 'error', denial: 'load-refused' })).toBe('load-refused');
    expect(resolveDocumentUnavailable({ ...base, localCacheHydrated: true, connectionStatus: 'error', denial: 'load-refused' }))
      .toBe('load-refused');
    expect(resolveDocumentUnavailable({ ...base, hydrated: true, connectionStatus: 'error', denial: 'load-refused' }))
      .toBe('load-refused');
  });

  it.each([
    ['whose room state the hub refused to load', 'state-refused'],
    ['whose shared state this tab couldn\'t apply', 'sync-failed'],
  ] as const)('reports a document %s', (_, denial) => {
    expect(resolveDocumentUnavailable({ ...base, hydrated: true, connectionStatus: 'error', denial })).toBe(denial);
  });
});
