import { $getRoot, $isTextNode } from 'lexical';
import { describe, expect, it } from 'vitest';
import type { components } from '#platform/http/api-schema';
import { resolveApiServerOrigin } from '#platform/net/origins';
import { createTestAuthAccount } from '#tests-common/auth-account';
import { installAuthenticatedApiFetch } from './_support/auth';
import { renderRemdoEditor } from './_support/render-editor';
import { COLLAB_LONG_TIMEOUT_MS } from './_support/timeouts';

const api = (path: string, init?: RequestInit) => fetch(`${resolveApiServerOrigin()}/api/notes${path}`, init);

async function createWorkspace(content: string): Promise<string> {
  const response = await api('', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      operations: [{ op: 'insert', parent: 'me', kind: 'workspace', text: 'Editor test', content }],
      expected: {},
      dryRun: false,
    }),
  });
  const created = await response.json() as components['schemas']['CallResult'];
  return String(created.results[0]!.ref);
}

async function readme(workspace: string): Promise<string> {
  const read = await (await api(`/${encodeURIComponent(`${workspace}/README.md`)}?content=true`)).json() as { content?: string };
  return read.content ?? '';
}

describe('a workspace document in the editor', { timeout: COLLAB_LONG_TIMEOUT_MS }, () => {
  it('saves what is typed to the workspace\'s file', async () => {
    // Only accounts allowed to use workspaces have them; the setup's default account isn't.
    const restore = await installAuthenticatedApiFetch({ ...createTestAuthAccount(), admin: true });
    const workspace = await createWorkspace('- Flights\n');
    const { api: remdo, unmount } = await renderRemdoEditor(workspace, {}, `workspace:${workspace}`);
    try {
      await expect.poll(() => remdo.validate(() => $getRoot().getTextContent())).toContain('Flights');

      await remdo.mutate(() => {
        const text = $getRoot().getAllTextNodes().find((node) => node.getTextContent() === 'Flights');
        if ($isTextNode(text)) text.setTextContent('Flights booked');
      });

      await expect.poll(() => readme(workspace), { timeout: 15_000 }).toBe('- Flights booked\n');
    } finally {
      unmount();
      restore();
    }
  });
});
