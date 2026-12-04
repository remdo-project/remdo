import { expect, test, withPageGuards } from '#e2e/fixtures';
import { createDocumentPath } from '#document-routes';
import { createTestAuthAccount } from '#tests-common/auth-account';
import { createAuthenticatedContext } from '../_support/auth-context';
import { createUserWorkspace, deleteUserWorkspace, shareUserWorkspace } from '../_support/documents';
import { ensureReady } from '../editor/_support/bridge';

test('owner deletes a workspace from its Home row after confirming', async ({ page }) => {
  await page.goto('/');
  const workspaceList = page.getByRole('list', { name: 'Workspaces', exact: true });
  await workspaceList.getByRole('button', { name: 'New Document', exact: true }).click();
  await expect(page).toHaveURL(/\/n\/[A-Za-z0-9]+$/u);
  const docId = new URL(page.url()).pathname.slice(3);
  await ensureReady(page);
  await page.goto('/');

  const row = workspaceList.locator(`[data-home-document-ref="${docId}"]`).locator('..');
  await row.hover();
  await row.getByRole('button', { name: /^Actions for/u }).click();
  await page.getByRole('menuitem', { name: 'Delete…' }).click();
  const dialog = page.getByRole('dialog', { name: /^Delete/u });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(row).toBeVisible();

  await row.hover();
  await row.getByRole('button', { name: /^Actions for/u }).click();
  await page.getByRole('menuitem', { name: 'Delete…' }).click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();

  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator(`[data-home-document-ref="${docId}"]`)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeFocused();
  const listing = await page.request.get('/api/notes/me');
  expect((await listing.json() as { children: Array<{ ref: string }> }).children.map(({ ref }) => ref)).not.toContain(docId);
});

test('owner deletes the open workspace from its header and leaves for Home', async ({ page }) => {
  await page.goto('/');
  const workspace = await createUserWorkspace(page, 'Doomed header');
  await page.goto(createDocumentPath(workspace));
  await ensureReady(page);

  await page.getByRole('heading', { level: 1 }).hover();
  await page.getByRole('button', { name: /^Actions for/u }).click();
  await page.getByRole('menuitem', { name: 'Delete…' }).click();
  await page.getByRole('dialog', { name: /^Delete/u }).getByRole('button', { name: 'Delete', exact: true }).click();

  await expect(page).toHaveURL('/');
  await expect(page.getByRole('combobox', { name: 'Search documents' })).toBeFocused();
  await expect(page.locator(`[data-home-document-ref="${workspace}"]`)).toHaveCount(0);
});

test('a member\'s open workspace leaves for Home with a notice when its owner deletes it', async ({ page, browser, contextOptions }, testInfo) => {
  const member = createTestAuthAccount();
  const memberContext = await createAuthenticatedContext(browser, contextOptions, member);
  try {
    await page.goto('/');
    const workspace = await createUserWorkspace(page, 'Deleted while open');
    await shareUserWorkspace(page, workspace, member.email);
    const memberPage = await memberContext.newPage();
    await withPageGuards(memberPage, async () => {
      await memberPage.goto(createDocumentPath(workspace));
      await ensureReady(memberPage);

      await deleteUserWorkspace(page, workspace);

      await expect(memberPage).toHaveURL('/');
      await expect(memberPage.getByRole('alert')).toContainText('This workspace is no longer available.');
      await expect(memberPage.locator(`[data-home-document-ref="${workspace}"]`)).toHaveCount(0);
    }, testInfo);
  } finally {
    await memberContext.close();
  }
});
