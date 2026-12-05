import { createUserWorkspace, shareUserWorkspace } from '../_support/documents';
import { expect, test, withPageGuards } from '#e2e/fixtures';
import { createAuthenticatedContext } from '../_support/auth-context';
import { createTestAuthAccount } from '#tests-common/auth-account';

function listedWorkspace(page: import('#e2e/fixtures').Page, workspaceId: string) {
  return page.getByRole('list', { name: 'Workspaces', exact: true })
    .locator(`[data-home-document-ref="${workspaceId}"]`);
}

test('Home lists workspaces created and shared by other clients without reloading', async ({ page, browser, contextOptions }, testInfo) => {
  const recipient = createTestAuthAccount();
  const recipientContext = await createAuthenticatedContext(browser, contextOptions, recipient);
  try {
    await page.goto('/');
    await expect(page.getByRole('list', { name: 'Workspaces', exact: true })).toBeVisible();
    const created = await createUserWorkspace(page, 'Created by another client');
    await expect(listedWorkspace(page, created)).toContainText('Created by another client');

    const recipientPage = await recipientContext.newPage();
    await withPageGuards(recipientPage, async () => {
      await recipientPage.goto('/');
      await expect(recipientPage.getByRole('list', { name: 'Workspaces', exact: true })).toBeVisible();
      await expect(listedWorkspace(recipientPage, created)).toHaveCount(0);
      await shareUserWorkspace(page, created, recipient.email);
      await expect(listedWorkspace(recipientPage, created)).toContainText('Created by another client');
    }, testInfo);
  } finally {
    await recipientContext.close();
  }
});
