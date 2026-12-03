import { expect, test, withPageGuards } from '#e2e/fixtures';
import type { components } from '#platform/http/api-schema';
import { createTestAuthAccount } from '#tests-common/auth-account';
import { createAuthenticatedContext } from '../_support/auth-context';
import { createUserWorkspace, shareUserWorkspace } from '../_support/documents';
import { ensureReady } from '../editor/_support/bridge';

test('suggests workspace sharing contacts in both directions without adding a member on selection', async ({ browser, contextOptions }, testInfo) => {
  const owner = createTestAuthAccount();
  const outgoing = { ...createTestAuthAccount(), name: 'User' };
  const incoming = { ...createTestAuthAccount(), name: 'Ada Sender' };
  const ownerContext = await createAuthenticatedContext(browser, contextOptions, owner);
  const outgoingContext = await createAuthenticatedContext(browser, contextOptions, outgoing);
  const incomingContext = await createAuthenticatedContext(browser, contextOptions, incoming);
  try {
    const page = await ownerContext.newPage();
    await withPageGuards(page, async () => {
      const outgoingPage = await outgoingContext.newPage();
      const incomingPage = await incomingContext.newPage();
      const target = { id: await createUserWorkspace(page, 'Private outline', '- a\n'), title: 'Private outline' };
      for (const name of ['Shared outline', 'Another previous share']) {
        await shareUserWorkspace(page, await createUserWorkspace(page, name), outgoing.email);
      }
      await shareUserWorkspace(outgoingPage, await createUserWorkspace(outgoingPage, 'Mutual connection'), owner.email);
      await shareUserWorkspace(incomingPage, await createUserWorkspace(incomingPage, 'Incoming connection'), owner.email);

      await page.goto('/');
      await page.getByRole('group', { name: 'Current Server', exact: true }).getByRole('button', { name: target.title, exact: true }).click();
      await ensureReady(page);
      await page.getByRole('button', { name: /^Share workspace —/u }).click();
      const dialog = page.getByRole('dialog', { name: `Share “${target.title}”`, exact: true });
      const field = dialog.getByRole('combobox', { name: 'Add a person by email', exact: true });
      const list = page.getByRole('listbox', { name: 'People from sharing', exact: true });
      await field.fill('example');
      await expect(list.getByRole('option')).toHaveText([
        `${outgoing.name}${outgoing.email}`,
        `${incoming.name}${incoming.email}`,
      ]);
      await field.fill(outgoing.name.slice(0, 3));
      await expect(list.getByRole('option')).toHaveCount(1);
      await field.press('ArrowDown');
      await field.press('Enter');
      await expect(field).toHaveValue(outgoing.email);
      await expect(field).toHaveAccessibleDescription(/Valid email format/u);
      await expect(list).toHaveCount(0);
      await expect(dialog.getByText('Only you have access.', { exact: true })).toBeVisible();

      // Selecting the same option again must keep the email as the committed value.
      await field.press('ArrowDown');
      await list.getByRole('option', { name: `${outgoing.name}, ${outgoing.email}`, exact: true }).click();
      await expect(field).toHaveValue(outgoing.email);
      await expect(field).toHaveAccessibleDescription(/Valid email format/u);
      await expect(dialog.getByText('Only you have access.', { exact: true })).toBeVisible();

      await field.fill(incoming.email);
      await expect(field).toHaveAccessibleDescription(/Valid email format/u);
      await list.getByRole('option', { name: `${incoming.name}, ${incoming.email}`, exact: true }).click();
      await expect(field).toHaveValue(incoming.email);
      await expect(field).toHaveAccessibleDescription(/Valid email format/u);

      await field.fill('example');
      await expect(list).toBeVisible();
      await field.press('Escape');
      await expect(list).toHaveCount(0);
      await expect(dialog).toBeVisible();
      await expect(field).toHaveValue('example');

      await page.setViewportSize({ width: 390, height: 844 });
      await field.fill(incoming.name);
      await expect(list.getByRole('option')).toHaveCount(1);
      const bounds = await list.boundingBox();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
      await list.getByRole('option', { name: `${incoming.name}, ${incoming.email}`, exact: true }).click();
      await expect(field).toHaveValue(incoming.email);
      await expect(dialog.getByText('Only you have access.', { exact: true })).toBeVisible();
      const before = await page.request.get('/api/workspaces');
      const listed = await before.json() as Array<components['schemas']['WorkspaceSharing']>;
      expect(listed.find((workspace) => workspace.id === target.id)!.members).toEqual([]);
      let acceptRequest!: (continueRequest: () => Promise<void>) => void;
      const grantRequest = new Promise<() => Promise<void>>(resolve => { acceptRequest = resolve; });
      const sharePath = `**/api/workspaces/${target.id}/access`;
      await page.route(sharePath, route => acceptRequest(() => route.continue()));
      await dialog.getByRole('button', { name: 'Add access', exact: true }).click();
      const continueGrant = await grantRequest;
      await expect(field).toBeDisabled();
      await dialog.getByRole('button', { name: 'Close', exact: true }).filter({ hasText: /^Close$/u }).click();
      await expect(dialog).toHaveCount(0);
      await continueGrant();
      await page.unroute(sharePath);

      const shareButton = page.getByRole('button', { name: 'Share workspace — Shared by you · 2 people have access', exact: true });
      await expect(shareButton).toBeVisible();
      await expect.poll(() => shareButton.locator('svg path').first().evaluate(node => getComputedStyle(node).fill)).not.toBe('none');
      await shareButton.click();
      await expect(dialog.getByText(incoming.email, { exact: true })).toBeVisible();
      await field.fill('example');
      await expect(list.getByRole('option')).toHaveText([`${outgoing.name}${outgoing.email}`]);

      await field.fill('someone-new@example.test');
      await expect(list).toHaveCount(0);
      await field.press('Tab');
      await expect(field).toHaveValue('someone-new@example.test');
      await dialog.getByRole('button', { name: 'Close', exact: true }).filter({ hasText: /^Close$/u }).click();
      await page.getByRole('button', { name: /^Share workspace —/u }).click();
      await expect(field).toHaveValue('');
    }, testInfo);
  } finally {
    await incomingContext.close();
    await outgoingContext.close();
    await ownerContext.close();
  }
});
