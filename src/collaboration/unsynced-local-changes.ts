/**
 * Origin-wide unsynced documents. The encrypted IndexedDB cache has no ack
 * watermark, so logout cannot inspect it. Each (document, tab) pair is its own
 * storage key so one tab's ack cannot drop another tab's mark. A session that
 * dies still dirty leaves its key; only that tab's ack or logout removes it.
 */
const KEY_PREFIX = 'remdo-unsynced:';
// A refused save affects the notebook's shared cache across all tabs.
const REFUSED_PREFIX = 'remdo-save-refused:';
const TAB_STORAGE_KEY = 'remdo-unsynced-tab-id';

function getLocalStorage(): Storage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

function getSessionStorage(): Storage | null {
  try {
    return globalThis.sessionStorage;
  } catch {
    return null;
  }
}

function tabId(): string {
  const storage = getSessionStorage();
  if (!storage) {
    return 'local';
  }
  let id = storage.getItem(TAB_STORAGE_KEY);
  if (!id) {
    const randomUUID = globalThis.crypto.randomUUID;
    id = typeof randomUUID === 'function'
      ? randomUUID.call(globalThis.crypto)
      : `${Date.now().toString(36)}-${Math.random().toString(16).slice(2)}`;
    storage.setItem(TAB_STORAGE_KEY, id);
  }
  return id;
}

function unsyncedKey(docId: string): string {
  return `${KEY_PREFIX}${encodeURIComponent(docId)}:${tabId()}`;
}

function storageKeys(storage: Storage, prefix: string): string[] {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key?.startsWith(prefix)) {
      keys.push(key);
    }
  }
  return keys;
}

export function markDocumentUnsynced(docId: string): void {
  getLocalStorage()?.setItem(unsyncedKey(docId), '1');
}

// Any tab's mark counts: tabs share the cache, so one tab can hydrate another's
// unacknowledged edits.
export function isDocumentUnsynced(docId: string): boolean {
  const storage = getLocalStorage();
  if (!storage) {
    return false;
  }
  // Rooms such as `notebook:<id>` hold the separator, so a document ID like `notebook` would match their keys.
  const documentPrefix = `${KEY_PREFIX}${encodeURIComponent(docId)}:`;
  return storageKeys(storage, KEY_PREFIX).some(key => key.startsWith(documentPrefix));
}

export function markDocumentSynced(docId: string): void {
  getLocalStorage()?.removeItem(unsyncedKey(docId));
}

function refusalPrefix(accountId: string): string {
  return `${REFUSED_PREFIX}${encodeURIComponent(accountId)}:`;
}

function refusalKey(accountId: string, room: string): string {
  return refusalPrefix(accountId) + room;
}

export function storedSaveRefusal(accountId: string, room: string): string | null {
  return getLocalStorage()?.getItem(refusalKey(accountId, room)) ?? null;
}

export function recordSaveRefusal(accountId: string, room: string, code: string | null): void {
  const storage = getLocalStorage();
  if (code === null) storage?.removeItem(refusalKey(accountId, room));
  else storage?.setItem(refusalKey(accountId, room), code);
}

export function refusedRooms(accountId: string): string[] {
  const storage = getLocalStorage();
  if (!storage) return [];
  const prefix = refusalPrefix(accountId);
  return storageKeys(storage, prefix).map(key => key.slice(prefix.length));
}

/** Counts every account's refusals, so logout warns about another account's copy without naming it. */
export function hasSaveRefusals(): boolean {
  const storage = getLocalStorage();
  return !!storage && storageKeys(storage, REFUSED_PREFIX).length > 0;
}

export function clearUnsyncedLocalChanges(): void {
  const storage = getLocalStorage();
  if (!storage) {
    return;
  }
  for (const key of [...storageKeys(storage, KEY_PREFIX), ...storageKeys(storage, REFUSED_PREFIX)]) {
    storage.removeItem(key);
  }
}

export function hasUnsyncedLocalChanges(): boolean {
  const storage = getLocalStorage();
  return !!storage && storageKeys(storage, KEY_PREFIX).length > 0;
}
