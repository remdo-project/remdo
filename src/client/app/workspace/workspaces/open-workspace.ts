// Workspaces have no routes yet, so Home opens one named in its location state.
export function openWorkspaceState(workspaceId: string) {
  return { openWorkspace: workspaceId };
}

export function openWorkspaceIdOf(state: unknown): string | null {
  const id = typeof state === 'object' && state !== null ? (state as { openWorkspace?: unknown }).openWorkspace : null;
  return typeof id === 'string' ? id : null;
}
