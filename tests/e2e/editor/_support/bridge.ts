import type { Page } from '@playwright/test';
import { parseDocumentRef } from '#document-routes';
import type { SerializedEditorState } from 'lexical';
import { readFixtureMarkdown } from '#tools/fixtures';

/** A fixture's test document by name, or an editor state, for the shapes test documents don't hold. */
export type EditorStart = string | SerializedEditorState;

export async function load(page: Page, start: EditorStart): Promise<void> {
  await ensureReady(page);
  await runWithRemdoTest(page, typeof start === 'string'
    ? { kind: 'start', source: await readFixtureMarkdown(start) }
    : { kind: 'load', stateJson: JSON.stringify(start) });
}

const TEST_DOCUMENT_MODULE = '/tests/_support/test-document.ts';

type RemdoTestAction =
  | { kind: 'ensure'; clear: boolean }
  | { kind: 'start'; source: string }
  | { kind: 'load'; stateJson: string }
  | { kind: 'getEditorState' }
  | { kind: 'waitForSynced' };

function resolveExpectedDocId(page: Page): string | null {
  const pathname = new URL(page.url()).pathname;
  const prefix = '/n/';
  if (!pathname.startsWith(prefix)) {
    return null;
  }
  return parseDocumentRef(pathname.slice(prefix.length))?.docId ?? null;
}

async function runWithRemdoTest(page: Page, action: RemdoTestAction): Promise<unknown> {
  const expectedDocId = resolveExpectedDocId(page);
  // The editor publishes its bridge only after collaboration syncs, which a
  // stalled API on a loaded CI runner has delayed by several seconds.
  await page.waitForFunction((expectedDocId) => {
    const bridges = globalThis.__remdoTestBridges?.list() ?? [];
    return expectedDocId ? bridges.some((b) => b.getCollabDocId() === expectedDocId) : bridges.length > 0;
  }, expectedDocId);
  return page.evaluate(async ({ action, expectedDocId, testDocumentModule }) => {
    const bridges = globalThis.__remdoTestBridges?.list() ?? [];
    const api = expectedDocId
      ? bridges.find((b) => b.getCollabDocId() === expectedDocId)
      : bridges[0];
    if (!api) {
      throw new Error(`remdo bridge is not available for doc ${expectedDocId ?? '<any>'}`);
    }

    if (action.kind === 'getEditorState') {
      return api.getEditorState();
    }

    if (action.kind === 'waitForSynced') {
      await api.waitForSynced();
      return null;
    }

    const bridge = api._bridge;

    if (action.kind === 'ensure') {
      await bridge.waitForCollaborationReady();
      if (action.clear) {
        await bridge.clear();
      }
      return null;
    }

    if (action.kind === 'start') {
      const { $startTestDocument } = await import(testDocumentModule) as typeof import('#tests-common/test-document');
      await api.mutate(() => $startTestDocument(action.source));
      return null;
    }

    await bridge.applySerializedState(action.stateJson);
    return null;
  }, { action, expectedDocId, testDocumentModule: TEST_DOCUMENT_MODULE });
}

export async function ensureReady(page: Page, opts: { clear?: boolean } = {}): Promise<void> {
  const { clear = false } = opts;
  await runWithRemdoTest(page, { kind: 'ensure', clear });
}

export async function getEditorState(page: Page): Promise<unknown> {
  await ensureReady(page);
  return runWithRemdoTest(page, { kind: 'getEditorState' });
}

export async function waitForSynced(page: Page): Promise<void> {
  await runWithRemdoTest(page, { kind: 'waitForSynced' });
}
