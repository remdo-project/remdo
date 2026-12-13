import { LOCAL_CACHE_ORIGIN } from './local-persistence';
import type * as Y from 'yjs';

import {
  asCollaborationProviderEvents,
  createProviderFactory,
  toCollaborationConnectionStatus,
  waitForSync,
} from './runtime';
import { isDocumentUnsynced, markDocumentSynced, markDocumentUnsynced } from './unsynced-local-changes';
import { trace } from '#platform/log';
import { requestPersistence } from './persistence-barrier';
import type {
  CollaborationConnectionStatus,
  CollaborationProviderInstance,
  CollaborationSessionProvider,
  MinimalProviderEvents,
  LocalPersistenceStatus,
  ProviderFactory,
  ConnectionDenial,
} from './runtime';

interface CollabSnapshot {
  docId: string;
  room: string;
  hydrated: boolean;
  synced: boolean;
  /**
   * Edits the server has not acknowledged. Unlike `synced`, a disconnect does
   * not set this: losing the connection does not create unsaved work.
   */
  hasLocalChanges: boolean;
  localCacheHydrated: boolean;
  localPersistenceStatus: LocalPersistenceStatus;
  saveRefusal: string | null;
  /** Why the connection stopped for good, while `connectionStatus` is `error`. */
  denial: ConnectionDenial | null;
  /** Whether the editor takes no edits, so `hasLocalChanges` can't save until it does. */
  readOnly: boolean;
  connectionStatus: CollaborationConnectionStatus;
  docEpoch: number;
  enabled: boolean;
}

type Listener = () => void;

interface SessionOptions {
  accountId?: string;
  linkKey?: string;
  enabled: boolean;
  docId: string;
  room: string;
  providerFactory?: ProviderFactory;
}

type ManagedProvider = (CollaborationSessionProvider & MinimalProviderEvents) | null;

// How long to wait for the connection to come back after a socket close before treating the
// sync as failed. This bounds an unrecoverable connection without capping a healthy-but-slow
// initial sync, which keeps a live connection and so never arms this deadline.
const AWAIT_SYNC_RECONNECT_TIMEOUT_MS = 30_000;

function isLocalCacheHydratedDoc(doc: Y.Doc): boolean {
  return doc.store.clients.size > 0;
}

/**
 * Headless collaboration session that owns provider lifecycle and readiness state.
 * React components subscribe via `subscribe` / `snapshot`; headless callers can use
 * `awaitSynced` directly. No DOM assumptions.
 */
export class CollabSession {
  readonly enabled: boolean;

  private providerFactory: ProviderFactory;
  private provider: ManagedProvider = null;
  private doc: Y.Doc | null = null;
  private listeners = new Set<Listener>();
  private awaitController: AbortController | null = null;
  private cleanup: (() => void) | null = null;
  private providerHadLocalChanges = false;
  private cacheOpened = false;
  private sawProviderAck = false;
  private unsavedLocalEdits = false;
  // The provider counts cached updates as pending whether or not the server
  // already holds them, so only the persisted marks distinguish cached edits
  // that were never acknowledged.
  private restoredUnsyncedEdits = false;
  private readOnly = false;
  private readonly accountId: string | undefined;
  private recompute: (() => void) | null = null;
  private state: CollabSnapshot;

  constructor(options: SessionOptions) {
    const { accountId, linkKey, enabled, docId, room, providerFactory } = options;
    this.enabled = enabled;
    this.accountId = accountId;
    this.providerFactory = providerFactory ?? createProviderFactory({ accountId, linkKey });
    this.state = {
      docId,
      room,
      hydrated: !enabled,
      hasLocalChanges: false,
      synced: !enabled,
      localCacheHydrated: !enabled,
      localPersistenceStatus: 'disabled',
      saveRefusal: null,
      denial: null,
      readOnly: false,
      connectionStatus: enabled ? 'connecting' : 'disconnected',
      docEpoch: 0,
      enabled,
    };
  }

  snapshot(): CollabSnapshot {
    return this.state;
  }

  getProvider(): CollaborationProviderInstance | null {
    return this.provider;
  }

  /**
   * Resolves once the hub has saved the document's current state, at once without collaboration;
   * rejects at once while disconnected, when the hub can't hear the request.
   */
  persist(): Promise<void> {
    if (!this.enabled) return Promise.resolve();
    if (!this.provider || this.state.connectionStatus !== 'connected') return Promise.reject(new Error('Collaboration is not connected.'));
    return requestPersistence(this.provider);
  }

  getDoc(): Y.Doc | null {
    return this.doc;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  attach(docMap: Map<string, Y.Doc>): void {
    if (!this.enabled) {
      throw new Error('Collaboration disabled');
    }

    this.teardown();
    const { docId, room } = this.state;
    this.restoredUnsyncedEdits = isDocumentUnsynced(this.accountId, room);
    trace('collab', 'session attach', { docId });

    const handleAttachFailure = (error: unknown) => {
      trace('collab', 'session attach failed', {
        docId,
        message: error instanceof Error ? error.message : String(error),
      });
      this.state = {
        ...this.state,
        hydrated: false,
        hasLocalChanges: false,
        synced: false,
        localCacheHydrated: false,
        saveRefusal: null,
        denial: null,
        connectionStatus: 'error',
      };
      this.notify();
    };

    try {
      const { provider, doc } = this.providerFactory(room, docMap);
      const events = asCollaborationProviderEvents(provider);
      this.provider = events;
      this.doc = doc;
      this.awaitController = new AbortController();

      const recomputeState = (
        patch: Partial<CollabSnapshot> = {},
        options: { forceUnsynced?: boolean } = {}
      ) => {
        const base = { ...this.state, ...patch };
        const hydrated = base.hydrated || base.localCacheHydrated || events.synced === true;
        const computedSynced = hydrated && events.synced === true && events.hasLocalChanges !== true;
        const synced = options.forceUnsynced ? false : computedSynced;
        const providerUnacked = events.hasLocalChanges === true;
        const { readOnly } = this;
        if (!providerUnacked) {
          if (events.synced === true) {
            this.sawProviderAck = true;
            this.restoredUnsyncedEdits = false;
          }
          this.unsavedLocalEdits = false;
        }
        // The server never acknowledges a viewer's update, and an editor that takes no edits writes
        // only its own normalization, so only edits from before, made or restored, are unsaved.
        const hasLocalChanges = this.unsavedLocalEdits
          || (((this.sawProviderAck && !readOnly) || this.restoredUnsyncedEdits) && providerUnacked);
        this.recordProviderLocalChanges(hasLocalChanges);
        if (events.localPersistenceStatus === 'enabled') this.cacheOpened = true;
        const nextState: CollabSnapshot = {
          ...base, hasLocalChanges, hydrated, synced, readOnly,
          localPersistenceStatus: events.localPersistenceStatus ?? 'disabled',
          saveRefusal: events.saveRefusal ?? null,
        };
        if (
          nextState.docId === this.state.docId &&
          nextState.hydrated === this.state.hydrated &&
          nextState.synced === this.state.synced &&
          nextState.hasLocalChanges === this.state.hasLocalChanges &&
          nextState.localCacheHydrated === this.state.localCacheHydrated &&
          nextState.localPersistenceStatus === this.state.localPersistenceStatus &&
          nextState.saveRefusal === this.state.saveRefusal &&
          nextState.denial === this.state.denial &&
          nextState.readOnly === this.state.readOnly &&
          nextState.connectionStatus === this.state.connectionStatus &&
          nextState.docEpoch === this.state.docEpoch &&
          nextState.enabled === this.state.enabled
        ) {
          return;
        }
        this.state = nextState;
        this.notify();
      };

      const handleDocUpdate = (_update: Uint8Array, origin: unknown) => {
        const fromCache = origin === LOCAL_CACHE_ORIGIN;
        // Another open tab's edits arrive through the cache after attach, and
        // that tab marks them before its cache write can reach this one.
        if (fromCache && !this.restoredUnsyncedEdits && isDocumentUnsynced(this.accountId, this.state.room)) {
          this.restoredUnsyncedEdits = true;
          recomputeState();
        }
        if (!fromCache && origin !== provider && !this.readOnly) {
          this.unsavedLocalEdits = true;
          recomputeState();
        }
        if (this.state.localCacheHydrated) return;
        if (!fromCache) return;
        trace('collab', 'local cache hydrated from local document updates', { docId: this.state.docId });
        recomputeState({ localCacheHydrated: true });
      };

      const updateFromProvider = () => {
        recomputeState();
      };

      const handleConnectionStatus = () => {
        const nextStatus = toCollaborationConnectionStatus(provider.status);
        if (nextStatus !== this.state.connectionStatus) {
          trace('collab', 'connection status changed', {
            docId: this.state.docId,
            from: this.state.connectionStatus,
            to: nextStatus,
          });
        }
        const reconnecting = nextStatus === 'connecting' || nextStatus === 'connected';
        recomputeState({ connectionStatus: nextStatus, ...(reconnecting && { denial: null }) });
      };

      const handleConnectionError = (payload: unknown) => {
        trace('collab', 'connection error', { docId: this.state.docId });
        const denial = (payload as { denial?: ConnectionDenial } | undefined)?.denial ?? null;
        recomputeState({ connectionStatus: 'error', denial }, { forceUnsynced: true });
      };

      const handleConnectionClose = () => {
        trace('collab', 'connection closed', { docId: this.state.docId });
        recomputeState({ connectionStatus: 'disconnected' }, { forceUnsynced: true });
      };

      this.recompute = () => recomputeState();
      doc.on('update', handleDocUpdate);
      events.on('sync', updateFromProvider);
      events.on('local-changes', updateFromProvider);
      events.on('local-persistence-status', updateFromProvider);
      events.on('save-refusal', updateFromProvider);
      events.on('connection-status', handleConnectionStatus);
      events.on('connection-close', handleConnectionClose);
      events.on('connection-error', handleConnectionError);

      this.cleanup = () => {
        doc.off('update', handleDocUpdate);
        events.off('sync', updateFromProvider);
        events.off('local-changes', updateFromProvider);
        events.off('local-persistence-status', updateFromProvider);
        events.off('save-refusal', updateFromProvider);
        events.off('connection-status', handleConnectionStatus);
        events.off('connection-close', handleConnectionClose);
        events.off('connection-error', handleConnectionError);
      };

      recomputeState({
        hydrated: false,
        hasLocalChanges: false,
        synced: false,
        localCacheHydrated: isLocalCacheHydratedDoc(doc),
        denial: null,
        connectionStatus: toCollaborationConnectionStatus(provider.status),
        docEpoch: this.state.docEpoch + 1,
      });
    } catch (error) {
      handleAttachFailure(error);
    }
  }

  /** Whether the editor takes edits, which decides whether its writes are the user's. */
  setReadOnly(readOnly: boolean) {
    if (readOnly === this.readOnly) return;
    this.readOnly = readOnly;
    if (this.recompute) {
      this.recompute();
      return;
    }
    this.state = { ...this.state, readOnly };
    this.notify();
  }

  detach() {
    this.teardown();
    if (!this.enabled) return;
    this.state = {
      ...this.state,
      hydrated: false,
      hasLocalChanges: false,
      synced: false,
      localCacheHydrated: false,
      localPersistenceStatus: 'disabled',
      saveRefusal: null,
      denial: null,
      connectionStatus: 'disconnected',
    };
    this.notify();
  }

  /**
   * Stop syncing for good once this tab fails to apply the shared state, before what its editor holds
   * from then can reach the server or the local copy; false when it had already stopped.
   */
  halt(): boolean {
    if (!this.provider) return false;
    this.teardown();
    this.state = { ...this.state, synced: false, connectionStatus: 'error', denial: 'sync-failed' };
    this.notify();
    return true;
  }

  async awaitSynced(signal?: AbortSignal) {
    if (!this.enabled) {
      return;
    }
    if (!this.provider || !this.awaitController) {
      throw new Error('Collaboration provider unavailable');
    }
    return waitForSync(this.provider, {
      signal: signal ? AbortSignal.any([this.awaitController.signal, signal]) : this.awaitController.signal,
      timeoutMs: null,
      reconnectTimeoutMs: AWAIT_SYNC_RECONNECT_TIMEOUT_MS,
    });
  }

  destroy() {
    this.teardown(true);
    this.listeners.clear();
  }

  private recordProviderLocalChanges(hasLocalChanges: boolean) {
    if (hasLocalChanges === this.providerHadLocalChanges) {
      return;
    }
    if (hasLocalChanges) {
      markDocumentUnsynced(this.accountId, this.state.room);
    } else {
      markDocumentSynced(this.accountId, this.state.room);
    }
    this.providerHadLocalChanges = hasLocalChanges;
  }

  private teardown(abortAwait = false) {
    this.cleanup?.();
    this.cleanup = null;
    this.recompute = null;
    // A still-dirty document stays in origin storage until a later provider acknowledges it,
    // unless no cache ever opened to hold its edits: then they leave with this session.
    // A cache that failed after opening may still hold the earlier ones.
    const uncached = !this.cacheOpened && this.state.localPersistenceStatus !== 'loading';
    if (this.providerHadLocalChanges && uncached) markDocumentSynced(this.accountId, this.state.room);
    this.providerHadLocalChanges = false;
    this.cacheOpened = false;
    this.sawProviderAck = false;
    this.unsavedLocalEdits = false;
    this.restoredUnsyncedEdits = false;

    if (abortAwait) {
      this.awaitController?.abort(new Error('Collaboration session destroyed'));
    } else {
      this.awaitController?.abort();
    }
    this.awaitController = null;

    if (this.provider) {
      this.provider.destroy();
      this.provider = null;
      this.doc = null;
    }
  }

  private notify() {
    for (const listener of Array.from(this.listeners)) {
      listener();
    }
  }
}
