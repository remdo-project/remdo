export const CURRENT_USER_BOOTSTRAP_STORAGE_KEY = 'remdo-current-user-bootstrap';
export const WORKSPACE_LIST_STORAGE_KEY = 'remdo-workspace-list';

function getAccountStorage(): Storage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export function clearStoredCurrentUserBootstrap(): void {
  getAccountStorage()?.removeItem(CURRENT_USER_BOOTSTRAP_STORAGE_KEY);
}

export function readStoredCurrentUserBootstrap(): string | null {
  return getAccountStorage()?.getItem(CURRENT_USER_BOOTSTRAP_STORAGE_KEY) ?? null;
}

export function writeStoredCurrentUserBootstrap(bootstrap: string): void {
  getAccountStorage()?.setItem(CURRENT_USER_BOOTSTRAP_STORAGE_KEY, bootstrap);
}

export function clearStoredWorkspaceList(): void {
  getAccountStorage()?.removeItem(WORKSPACE_LIST_STORAGE_KEY);
}

export function readStoredWorkspaceList(userId: string): unknown {
  try {
    const stored = JSON.parse(getAccountStorage()?.getItem(WORKSPACE_LIST_STORAGE_KEY) ?? 'null') as { userId?: unknown; list?: unknown } | null;
    return stored?.userId === userId ? stored.list : null;
  } catch {
    return null;
  }
}

export function writeStoredWorkspaceList(userId: string, list: unknown): void {
  try {
    getAccountStorage()?.setItem(WORKSPACE_LIST_STORAGE_KEY, JSON.stringify({ userId, list }));
  } catch {
    // A full or refusing store only costs the offline copy; the read it records still succeeded.
  }
}
