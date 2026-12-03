export const WORKSPACE_UNAVAILABLE_STATE = { workspaceUnavailable: true } as const;

export function isWorkspaceUnavailableState(state: unknown): boolean {
  return typeof state === 'object' && state !== null
    && (state as { workspaceUnavailable?: unknown }).workspaceUnavailable === true;
}
