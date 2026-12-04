import { render } from '@testing-library/react';
import type { RemdoTestApi } from '#client/editor/dev';
import { getTestBridgeRegistry } from '#client/editor/dev/testBridgeRegistry';
import type { EditorViewBindings } from '#client/editor/view/EditorViewProvider';
import { TestEditorView } from './test-editor-view';
import { TestMantineProvider } from '#tests';
import { config } from '#config';
import { workspaceRoom } from '#platform/net/workspace-room';

/**
 * Renders the RemDo editor for tests and resolves its remdoTest bridge.
 * Registers for the next bridge before rendering so concurrent editors (collab
 * peers) each resolve to their own bridge, then waits for collaboration ready.
 * With collaboration, `docId` names a workspace whose room opens unless `room`
 * names another, such as an editor document's own.
 */
export async function renderRemdoEditor(
  docId: string,
  { viewProps = {}, room = config.env.COLLAB_ENABLED ? workspaceRoom(docId) : undefined }: { viewProps?: EditorViewBindings; room?: string } = {},
): Promise<{
  api: RemdoTestApi;
  unmount: () => void;
}> {
  // Register before rendering so this render captures the bridge its own editor
  // mounts, not one from a previously or concurrently rendered editor.
  const bridgeReady = getTestBridgeRegistry().waitForNext();

  const { unmount } = render(
    <TestMantineProvider>
      <TestEditorView docId={docId} room={room} viewProps={viewProps} />
    </TestMantineProvider>
  );

  const api = await bridgeReady;
  await api._bridge.waitForCollaborationReady();
  return { api, unmount };
}
