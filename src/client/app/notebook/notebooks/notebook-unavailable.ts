export const NOTEBOOK_UNAVAILABLE_STATE = { notebookUnavailable: true } as const;

export function isNotebookUnavailableState(state: unknown): boolean {
  return typeof state === 'object' && state !== null
    && (state as { notebookUnavailable?: unknown }).notebookUnavailable === true;
}
