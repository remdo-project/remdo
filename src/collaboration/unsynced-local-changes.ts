/**
 * The device's record of notebooks whose cached copy may hold work the server lacks. The encrypted
 * IndexedDB cache has no ack watermark, so logout cannot inspect it. Each (account, room, tab) is its
 * own key so one tab's ack cannot drop another tab's mark. Tab ids last one page load, and a tab that
 * marks holds a Web Lock named for its id until it unloads, so a mark whose lock is free belongs to
 * a tab that closed, crashed, or reloaded: its edits are only in the cache.
 */
const KEY_PREFIX = 'remdo-unsynced:';
// A refused save affects the notebook's shared cache across all tabs.
const REFUSED_PREFIX = 'remdo-save-refused:';
const TAB_LOCK_PREFIX = 'remdo-tab:';

export type LocalRisk =
  | { kind: 'unsynced'; account: string | null; room: string; tab: string }
  | { kind: 'refused'; account: string | null; room: string; code: string };

function getLocalStorage(): Storage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

// `randomUUID` is secure-context-only; development may serve http://<host>.
const tab = typeof globalThis.crypto.randomUUID === 'function'
  ? globalThis.crypto.randomUUID()
  : `${Date.now().toString(36)}-${Math.random().toString(16).slice(2)}`;
let tabLockRequested = false;

export function currentTab(): string {
  return tab;
}

function hasWebLocks(): boolean {
  return typeof navigator !== 'undefined' && 'locks' in navigator;
}

function holdTabLock() {
  // Web Locks need a secure context too; without them no tab can be shown to be gone.
  if (tabLockRequested || !hasWebLocks()) return;
  tabLockRequested = true;
  void navigator.locks.request(TAB_LOCK_PREFIX + tab, () => new Promise<never>(() => {}));
}

/** The tabs holding their lock, or null when this browser can't tell. */
export async function liveTabs(): Promise<Set<string> | null> {
  if (!hasWebLocks()) return null;
  try {
    const { held = [] } = await navigator.locks.query();
    return new Set(held.flatMap(({ name }) => name?.startsWith(TAB_LOCK_PREFIX) ? [name.slice(TAB_LOCK_PREFIX.length)] : []));
  } catch {
    return null;
  }
}

function encode(value: string | undefined): string {
  return encodeURIComponent(value ?? '');
}

function unsyncedKey(account: string | undefined, room: string, owner = tab): string {
  return `${KEY_PREFIX}${encode(account)}:${encode(room)}:${owner}`;
}

function refusalKey(account: string, room: string): string {
  return `${REFUSED_PREFIX}${encode(account)}:${encode(room)}`;
}

function storedKeys(): string[] {
  const storage = getLocalStorage();
  if (!storage) return [];
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key?.startsWith(KEY_PREFIX) || key?.startsWith(REFUSED_PREFIX)) keys.push(key);
  }
  return keys.sort();
}

function decode(value: string | undefined): string | null {
  try {
    return value === undefined ? null : decodeURIComponent(value);
  } catch {
    return null;
  }
}

/** A key this version can't read counts as another account's, so logout still warns and clears it. */
export function readLocalRisk(): LocalRisk[] {
  const storage = getLocalStorage();
  return storedKeys().map((key): LocalRisk => {
    if (key.startsWith(REFUSED_PREFIX)) {
      const [account, room, ...extra] = key.slice(REFUSED_PREFIX.length).split(':');
      const decodedRoom = extra.length ? null : decode(room);
      return {
        kind: 'refused',
        account: decodedRoom === null ? null : decode(account),
        room: decodedRoom ?? key,
        code: storage?.getItem(key) ?? '',
      };
    }
    const [account, room, owner, ...extra] = key.slice(KEY_PREFIX.length).split(':');
    const decodedRoom = extra.length || !owner ? null : decode(room);
    return { kind: 'unsynced', account: decodedRoom === null ? null : decode(account), room: decodedRoom ?? key, tab: owner ?? '' };
  });
}

export function markDocumentUnsynced(account: string | undefined, room: string): void {
  holdTabLock();
  getLocalStorage()?.setItem(unsyncedKey(account, room), '1');
}

export function markDocumentSynced(account: string | undefined, room: string): void {
  getLocalStorage()?.removeItem(unsyncedKey(account, room));
}

// Any tab's mark counts: tabs share the cache, so one tab can hydrate another's
// unacknowledged edits.
export function isDocumentUnsynced(account: string | undefined, room: string): boolean {
  const prefix = `${KEY_PREFIX}${encode(account)}:${encode(room)}:`;
  return storedKeys().some(key => key.startsWith(prefix));
}

/** Forgets a room the server now holds, keeping the marks of tabs that may have edited it since. */
export function forgetSavedRoom(account: string, room: string, closed: (owner: string) => boolean): void {
  const storage = getLocalStorage();
  for (const risk of readLocalRisk()) {
    if (risk.kind !== 'unsynced' || risk.account !== account || risk.room !== room) continue;
    if (risk.tab === tab || closed(risk.tab)) storage?.removeItem(unsyncedKey(account, room, risk.tab));
  }
  storage?.removeItem(refusalKey(account, room));
}

export function storedSaveRefusal(account: string, room: string): string | null {
  return getLocalStorage()?.getItem(refusalKey(account, room)) ?? null;
}

export function recordSaveRefusal(account: string, room: string, code: string | null): void {
  const storage = getLocalStorage();
  if (code === null) storage?.removeItem(refusalKey(account, room));
  else storage?.setItem(refusalKey(account, room), code);
}

export function clearUnsyncedLocalChanges(): void {
  const storage = getLocalStorage();
  for (const key of storedKeys()) storage?.removeItem(key);
}
