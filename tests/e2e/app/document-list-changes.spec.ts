import { createUserNotebook, shareUserNotebook } from '../_support/documents';
import { expect, test, withPageGuards } from '#e2e/fixtures';
import { createAuthenticatedContext } from '../_support/auth-context';
import { createTestAuthAccount } from '#tests-common/auth-account';

function listedNotebook(page: import('#e2e/fixtures').Page, notebookId: string) {
  return page.getByRole('list', { name: 'Notebooks', exact: true })
    .locator(`[data-home-document-ref="${notebookId}"]`);
}

test('Home lists notebooks created and shared by other clients without reloading', async ({ page, browser, contextOptions }, testInfo) => {
  const recipient = createTestAuthAccount();
  const recipientContext = await createAuthenticatedContext(browser, contextOptions, recipient);
  try {
    await page.goto('/');
    await expect(page.getByRole('list', { name: 'Notebooks', exact: true })).toBeVisible();
    const created = await createUserNotebook(page, 'Created by another client');
    await expect(listedNotebook(page, created)).toContainText('Created by another client');

    const recipientPage = await recipientContext.newPage();
    await withPageGuards(recipientPage, async () => {
      await recipientPage.goto('/');
      await expect(recipientPage.getByRole('list', { name: 'Notebooks', exact: true })).toBeVisible();
      await expect(listedNotebook(recipientPage, created)).toHaveCount(0);
      await shareUserNotebook(page, created, recipient.email);
      await expect(listedNotebook(recipientPage, created)).toContainText('Created by another client');
    }, testInfo);
  } finally {
    await recipientContext.close();
  }
});
