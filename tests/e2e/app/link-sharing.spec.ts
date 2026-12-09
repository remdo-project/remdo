import { attachPageGuards, expect, test } from '#e2e/fixtures';
import { ensureReady } from '../editor/_support/bridge';
import { noteRow, zoomBreadcrumbs } from '../editor/_support/locators';
import { openNoteMenu } from '../editor/_support/menu';
import { createUserNotebook } from '../_support/documents';

test('a signed-out visitor reads a notebook through its link until the owner resets it', async ({ page, browser, contextOptions }) => {
  test.slow();
  const id = await createUserNotebook(page, 'Link plan', '- Day one\n    - Alfama\n- Day two\n');
  await page.goto(`/n/${id}`);
  const editor = page.getByRole('textbox', { name: 'Outline' });
  await ensureReady(page);

  const shareButton = page.getByRole('button', { name: /^Share notebook —/u });
  await shareButton.click();
  const dialog = page.getByRole('dialog', { name: 'Share “Link plan”', exact: true });
  await dialog.getByRole('button', { name: /Access for anyone with the link/u }).click();
  await page.getByRole('option', { name: 'Can view', exact: true }).click();
  const linkField = dialog.getByRole('textbox', { name: 'Link to this notebook' });
  await expect(linkField).toHaveValue(new RegExp(`/n/${id}#key=\\w{22}$`, 'u'));
  const link = await linkField.inputValue();
  await dialog.getByRole('button', { name: 'Close', exact: true }).filter({ hasText: /^Close$/u }).click();
  await expect(shareButton).toHaveAccessibleName('Share notebook — Shared by you · Anyone with the link can view');

  const visitorContext = await browser.newContext(contextOptions);
  try {
    const visitor = await visitorContext.newPage();
    const detach = attachPageGuards(visitor);
    await visitor.goto(link);
    const outline = visitor.getByRole('textbox', { name: 'Outline' });
    await expect(outline).toContainText('Day two');
    await expect(outline).toHaveAttribute('contenteditable', 'false');
    await expect(visitor.getByText('You\'re viewing with a link, read-only.')).toBeVisible();
    await expect(visitor.getByText(/^Shared by /u)).toBeVisible();
    await expect(visitor.getByRole('button', { name: /^Share notebook/u })).toHaveCount(0);
    await expect(visitor.getByRole('button', { name: 'Bold' })).toHaveCount(0);

    await editor.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' edited');
    await expect(outline).toContainText('Day two edited');

    // A zoomed address keeps the key, so it reloads to the same note.
    const menu = await openNoteMenu(visitor, 'Day one');
    await menu.item('zoom').click();
    await expect(visitor).toHaveURL(new RegExp(`/n/${id}_\\w+${new URL(link).hash}$`, 'u'));
    await visitor.reload();
    await expect(zoomBreadcrumbs(visitor).locator('[aria-current="page"]')).toHaveText('Day one');
    await expect(noteRow(visitor, 'Alfama')).toBeVisible();
    await expect(noteRow(visitor, 'Day two')).toBeHidden();
    await expect(visitor.getByRole('button', { name: 'Bold' })).toHaveCount(0);
    expect(await visitor.evaluate(async () => (await indexedDB.databases()).length)).toBe(0);

    await shareButton.click();
    await dialog.getByRole('button', { name: 'Reset link', exact: true }).click();
    await expect(dialog.getByText('The link was reset. The old one no longer opens this notebook.')).toBeVisible();
    await expect(linkField).not.toHaveValue(link);

    await expect(visitor.getByRole('heading', { name: 'This link doesn\'t open a notebook' })).toBeVisible();
    await expect(visitor.getByRole('textbox', { name: 'Outline' })).toHaveCount(0);
    detach();
  } finally {
    await visitorContext.close();
  }
});
