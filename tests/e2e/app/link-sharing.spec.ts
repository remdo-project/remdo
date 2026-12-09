import { attachPageGuards, expect, test } from '#e2e/fixtures';
import { ensureReady } from '../editor/_support/bridge';
import { noteRow, zoomBreadcrumbs } from '../editor/_support/locators';
import { openNoteMenu } from '../editor/_support/menu';
import { createAuthenticatedContext } from '../_support/auth-context';
import { accountNotebooks, createUserNotebook } from '../_support/documents';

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
  const strangerContext = await createAuthenticatedContext(browser, contextOptions);
  try {
    const visitor = await visitorContext.newPage();
    const detach = attachPageGuards(visitor);
    const stranger = await strangerContext.newPage();
    const detachStranger = attachPageGuards(stranger);
    await visitor.goto(link);
    const outline = visitor.getByRole('textbox', { name: 'Outline' });
    await expect(outline).toContainText('Day two');
    await expect(outline).toHaveAttribute('contenteditable', 'false');
    await expect(visitor.getByText('You\'re viewing with a link, read-only.')).toBeVisible();
    await expect(visitor.getByText(/^Shared by /u)).toBeVisible();
    // Signing in returns to the notebook, without the key.
    const signIn = await visitor.locator('.link-view-banner').getByRole('link', { name: 'Sign in' }).getAttribute('href');
    expect(new URL(signIn!, link).searchParams.get('next')).toBe(`/?${new URLSearchParams({ next: `/n/${id}` })}`);
    await expect(visitor.getByRole('button', { name: /^Share notebook/u })).toHaveCount(0);
    await expect(visitor.getByRole('button', { name: 'Bold' })).toHaveCount(0);

    await editor.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' edited');
    await expect(outline).toContainText('Day two edited');

    // The canonical address keeps the key the request never carries.
    await visitor.goto(`/n/%20${id}${new URL(link).hash}`);
    await expect(visitor).toHaveURL(link);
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

    // A signed-in account the notebook isn't shared with reads it the same way, without keeping it.
    await stranger.goto(link);
    const strangerOutline = stranger.getByRole('textbox', { name: 'Outline' });
    await expect(strangerOutline).toContainText('Day two edited');
    await expect(strangerOutline).toHaveAttribute('contenteditable', 'false');
    await expect(stranger.getByText('You\'re viewing with a link. It isn\'t added to your notebooks.')).toBeVisible();
    await expect(stranger.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('button', { name: 'Home' })).toBeVisible();
    await expect(stranger.getByRole('button', { name: 'Bold' })).toHaveCount(0);
    expect((await accountNotebooks(stranger)).map(({ ref }) => ref)).not.toContain(id);

    // The owner opening their own link gets their own editable notebook.
    await page.goto(link);
    await expect(editor).toHaveAttribute('contenteditable', 'true');
    await expect(page.getByText(/^You're viewing with a link/u)).toHaveCount(0);

    await shareButton.click();
    await dialog.getByRole('button', { name: 'Reset link', exact: true }).click();
    await expect(dialog.getByText('The link was reset. The old one no longer opens this notebook.')).toBeVisible();
    await expect(linkField).not.toHaveValue(link);

    await expect(visitor.getByRole('heading', { name: 'This link doesn\'t open a notebook' })).toBeVisible();
    await expect(visitor.getByRole('textbox', { name: 'Outline' })).toHaveCount(0);
    await expect(stranger.getByRole('heading', { name: 'This link doesn\'t open a notebook' })).toBeVisible();
    await stranger.getByRole('link', { name: 'Go to Home' }).click();
    await expect(stranger.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
    detach();
    detachStranger();
  } finally {
    await visitorContext.close();
    await strangerContext.close();
  }
});
