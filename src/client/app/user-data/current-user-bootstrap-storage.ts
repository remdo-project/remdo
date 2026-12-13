import type { components } from '#platform/http/api-schema';

type NoteRead = components['schemas']['Note'];

export const CURRENT_USER_BOOTSTRAP_STORAGE_KEY = 'remdo-current-user-bootstrap';
export const NOTEBOOK_LIST_STORAGE_KEY = 'remdo-notebook-list';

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

export function clearStoredNotebookList(): void {
  getAccountStorage()?.removeItem(NOTEBOOK_LIST_STORAGE_KEY);
}

function storedAccount(stored: unknown): NoteRead | null {
  const children = (stored as { children?: unknown } | null)?.children;
  const listed = Array.isArray(children) && children.every((notebook: Partial<Record<keyof NoteRead, unknown>> | null) => (
    typeof notebook?.ref === 'string' && typeof notebook.text === 'string' && Array.isArray(notebook.operations)
  ));
  return listed ? stored as NoteRead : null;
}

export function readStoredNotebookList(userId: string): NoteRead | null {
  try {
    const stored = JSON.parse(getAccountStorage()?.getItem(NOTEBOOK_LIST_STORAGE_KEY) ?? 'null') as { userId?: unknown; list?: unknown } | null;
    return stored?.userId === userId ? storedAccount(stored.list) : null;
  } catch {
    return null;
  }
}

export function writeStoredNotebookList(userId: string, list: unknown): void {
  try {
    getAccountStorage()?.setItem(NOTEBOOK_LIST_STORAGE_KEY, JSON.stringify({ userId, list }));
  } catch {
    // A full or refusing store only costs the offline copy; the read it records still succeeded.
  }
}
