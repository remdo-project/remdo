import { $getRoot, $isTextNode } from 'lexical';
import { describe, expect, it } from 'vitest';
import { workspaceRoom } from '#platform/net/workspace-room';
import { createTestAuthAccount } from '#tests-common/auth-account';
import { installAuthenticatedApiFetch } from './_support/auth';
import { renderRemdoEditor } from './_support/render-editor';
import { createWorkspace, readme } from './_support/workspaces';
import { COLLAB_LONG_TIMEOUT_MS } from './_support/timeouts';

describe('a workspace document in the editor', { timeout: COLLAB_LONG_TIMEOUT_MS }, () => {
  it('saves what is typed to the workspace\'s file', async () => {
    // Only accounts allowed to use workspaces have them; the setup's default account isn't.
    const restore = await installAuthenticatedApiFetch({ ...createTestAuthAccount(), admin: true });
    const workspace = await createWorkspace('- Flights\n');
    const { api: remdo, unmount } = await renderRemdoEditor(workspace, { room: workspaceRoom(workspace) });
    try {
      await expect.poll(() => remdo.validate(() => $getRoot().getTextContent())).toContain('Flights');

      await remdo.mutate(() => {
        const text = $getRoot().getAllTextNodes().find((node) => node.getTextContent() === 'Flights');
        if ($isTextNode(text)) text.setTextContent('Flights booked');
      });

      await expect.poll(async () => (await readme(workspace)).content, { timeout: 15_000 }).toBe('- Flights booked\n');
    } finally {
      unmount();
      restore();
    }
  });
});
