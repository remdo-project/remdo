import assert from 'node:assert';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { expect } from 'vitest';
import { config } from '#config';
import { createUniqueNoteId } from '#domain/notes/ids';
import type { components } from '#platform/http/api-schema';
import { requestPersistence } from '#collaboration/persistence-barrier';
import { asCollaborationProviderEvents, createProviderFactory, waitForSync } from '#collaboration/runtime';
import { resolveApiServerOrigin, resolveCollabServerOrigin } from '#platform/net/origins';
import { notebookRoom } from '#platform/net/notebook-room';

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

export async function readme(notebook: string, query = 'content=true') {
  const response = await fetch(`${resolveApiServerOrigin()}/api/notes/${notebook}/README.md?${query}`);
  const note = await response.json() as components['schemas']['Note'];
  if (note.kind !== 'document') throw new Error(`${notebook}/README.md is a ${note.kind}, not a document.`);
  return note;
}

export async function createNotebook(content: string, text = 'Test notebook') {
  const created = await call([{ op: 'insert', parent: 'me', kind: 'notebook', text, content }]);
  return String(created.results[0]!.ref);
}

const LOCAL_DOCUMENT_ID = 'localDocument';

/** A new notebook for a test's editors; without collaboration, the local document they share. */
export async function createTestNotebook() {
  return config.env.COLLAB_ENABLED ? await createNotebook('') : LOCAL_DOCUMENT_ID;
}

/** A new notebook no other editor of the test shares, with or without collaboration. */
export async function createSeparateTestNotebook() {
  return config.env.COLLAB_ENABLED ? await createNotebook('') : createUniqueNoteId();
}

export async function openNotebookRoom(notebook: string) {
  const { provider, doc } = createProviderFactory({ visibleOrigin: resolveCollabServerOrigin() })(notebookRoom(notebook), new Map());
  assert(provider instanceof HocuspocusProvider);
  await provider.connect();
  await waitForSync(asCollaborationProviderEvents(provider));
  return {
    doc,
    awareness: provider.awareness,
    async persisted() {
      await waitForSync(asCollaborationProviderEvents(provider));
      await requestPersistence(provider);
    },
    close() {
      provider.destroy();
      doc.destroy();
    },
  };
}
