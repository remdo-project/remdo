import { test } from '#e2e/fixtures';
import { createUniqueNoteId } from '#domain/notes/ids';
import { workspaceRoom } from '#platform/net/workspace-room';
import { expectCollaborationDenied } from '../_support/documents';

test('denies collaboration access for an unregistered workspace', async ({ page }) => {
  await page.goto('/');
  await expectCollaborationDenied(page, workspaceRoom(createUniqueNoteId()));
});
