import { expect } from 'vitest';
import { config } from '#config';
import type { components } from '#platform/http/api-schema';
import { resolveApiServerOrigin } from '#platform/net/origins';
import { workspaceRoom } from '#platform/net/workspace-room';

type CallResult = components['schemas']['CallResult'];

export async function call(operations: Array<components['schemas']['OperationRequest']>, expected: Record<string, string | null> = {}) {
  const response = await fetch(`${resolveApiServerOrigin()}/api/notes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ operations, expected, dryRun: false }),
  });
  expect(response.ok).toBe(true);
  return await response.json() as CallResult;
}

export async function readme(workspace: string, query = 'content=true') {
  const response = await fetch(`${resolveApiServerOrigin()}/api/notes/${workspace}/README.md?${query}`);
  const note = await response.json() as components['schemas']['Note'];
  if (note.kind !== 'document') throw new Error(`${workspace}/README.md is a ${note.kind}, not a document.`);
  return note;
}

export async function createWorkspace(content: string, text = 'Test workspace') {
  const created = await call([{ op: 'insert', parent: 'me', kind: 'workspace', text, content }]);
  return String(created.results[0]!.ref);
}

const harnessWorkspaces = new Set<string>();

/** A new workspace for a test's editors, whose room `testRoom` names; without collaboration, `localId`. */
export async function createTestWorkspace(localId = config.env.DEV_DOCUMENT_ID) {
  if (!config.env.COLLAB_ENABLED) return localId;
  const workspace = await createWorkspace('');
  harnessWorkspaces.add(workspace);
  return workspace;
}

/** The room of a document the harness opened: its workspace's room, or the editor document's own. */
export const testRoom = (docId: string) => (harnessWorkspaces.has(docId) ? workspaceRoom(docId) : undefined);
