import { test } from '#e2e/fixtures';
import { createUniqueNoteId } from '#domain/notes/ids';
import { notebookRoom } from '#platform/net/notebook-room';
import { expectCollaborationDenied } from '../_support/documents';

test('denies collaboration access for an unregistered notebook', async ({ page }) => {
  await page.goto('/');
  await expectCollaborationDenied(page, notebookRoom(createUniqueNoteId()));
});
