import { expect } from 'vitest';
import { config } from '#config';
import { createUniqueNoteId } from '#domain/notes/ids';
import type { components } from '#platform/http/api-schema';
import { resolveApiServerOrigin } from '#platform/net/origins';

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

/** A new workspace for a test's editors; without collaboration, the local document they share. */
export async function createTestWorkspace() {
  return config.env.COLLAB_ENABLED ? await createWorkspace('') : config.env.DEV_DOCUMENT_ID;
}

/** A new workspace no other editor of the test shares, with or without collaboration. */
export async function createSeparateTestWorkspace() {
  return config.env.COLLAB_ENABLED ? await createWorkspace('') : createUniqueNoteId();
}
