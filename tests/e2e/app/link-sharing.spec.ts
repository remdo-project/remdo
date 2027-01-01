import { attachPageGuards, expect, test } from '#e2e/fixtures';
import { ensureReady } from '../editor/_support/bridge';
import { noteRow, setCaretAtText, zoomRoot } from '../editor/_support/locators';
import { openNoteMenu } from '../editor/_support/menu';
import { createAuthenticatedContext } from '../_support/auth-context';
import { accountNotebooks, callNotes, createUserNotebook, setUserNotebookLink } from '../_support/documents';
import { createTestAuthAccount } from '#tests-common/auth-account';
import { provisionDjangoUser } from '../../../tools/lib/django-user';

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
  const signInContext = await browser.newContext(contextOptions);
  try {
    const visitor = await visitorContext.newPage();
    const detach = attachPageGuards(visitor);
    const stranger = await strangerContext.newPage();
    const detachStranger = attachPageGuards(stranger);
    await visitor.goto(link);
    const outline = visitor.getByRole('textbox', { name: 'Outline' });
    await expect(outline).toContainText('Day two');
    await expect(outline).toHaveAttribute('contenteditable', 'false');
    await expect(visitor.getByText('Read-only.')).toBeVisible();
    await expect(visitor.getByText(/^Shared by /u)).toBeVisible();
    // Sign-in's address carries the notebook's path, never the key, from the banner and header alike.
    const signIn = await visitor.locator('.link-view-banner').getByRole('link', { name: 'Sign in' }).getAttribute('href');
    expect(new URL(signIn!, link).searchParams.get('next')).toBe(`/?${new URLSearchParams({ next: `/n/${id}` })}`);
    await expect(visitor.locator('[data-slot="header-links"]').getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', signIn!);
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
    await expect(zoomRoot(visitor)).toHaveText('Day one');
    await expect(noteRow(visitor, 'Alfama')).toBeVisible();
    await expect(noteRow(visitor, 'Day two')).toBeHidden();
    await expect(visitor.getByRole('button', { name: 'Bold' })).toHaveCount(0);
    expect(await visitor.evaluate(async () => (await indexedDB.databases()).length)).toBe(0);

    // A signed-in account the notebook isn't shared with reads it the same way, without keeping it.
    await stranger.goto(link);
    const strangerOutline = stranger.getByRole('textbox', { name: 'Outline' });
    await expect(strangerOutline).toContainText('Day two edited');
    await expect(strangerOutline).toHaveAttribute('contenteditable', 'false');
    await expect(stranger.getByText('Read-only. This notebook isn’t added to your notebooks.')).toBeVisible();
    await expect(stranger.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('button', { name: 'Home' })).toBeVisible();
    await expect(stranger.getByRole('button', { name: 'Bold' })).toHaveCount(0);
    expect((await accountNotebooks(stranger)).map(({ ref }) => ref)).not.toContain(id);

    // Signing in from the link returns to it, for an account the notebook isn't shared with too.
    const newcomer = createTestAuthAccount();
    await provisionDjangoUser(newcomer);
    const signingIn = await signInContext.newPage();
    const detachSigningIn = attachPageGuards(signingIn);
    await signingIn.goto(link);
    await signingIn.locator('[data-slot="header-links"]').getByRole('link', { name: 'Sign in' }).click();
    await signingIn.getByRole('textbox', { name: 'Email:', exact: true }).fill(newcomer.email);
    await signingIn.getByLabel(/^Password/u).fill(newcomer.password);
    await signingIn.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(signingIn).toHaveURL(link);
    await expect(signingIn.getByText('Read-only. This notebook isn’t added to your notebooks.')).toBeVisible();
    expect(await signingIn.evaluate(() => sessionStorage.length)).toBe(0);
    detachSigningIn();

    // The owner opening their own link gets their own editable notebook.
    await page.goto(link);
    await expect(editor).toHaveAttribute('contenteditable', 'true');
    await expect(page.getByRole('region', { name: 'Viewing with a link' })).toHaveCount(0);

    await shareButton.click();
    await dialog.getByRole('button', { name: 'Reset link', exact: true }).click();
    await expect(dialog.getByText('The link was reset. The old one no longer opens this notebook.')).toBeVisible();
    await expect(linkField).not.toHaveValue(link);

    await expect(visitor.getByRole('heading', { name: 'This link doesn’t open a notebook' })).toBeVisible();
    await expect(visitor.getByRole('textbox', { name: 'Outline' })).toHaveCount(0);
    // Its Sign in returns to the link too, which then explains itself to whoever signed in.
    await visitor.locator('.link-view-dead').getByRole('link', { name: 'Sign in' }).click();
    await visitor.waitForURL(/\/accounts\/login\//u);
    expect(await visitor.evaluate((key) => sessionStorage.getItem(key), `remdo-link-key:${id}`)).toBe(new URL(link).hash.slice('#key='.length));
    await expect(stranger.getByRole('heading', { name: 'This link doesn’t open a notebook' })).toBeVisible();
    await stranger.getByRole('link', { name: 'Go to Home' }).click();
    await expect(stranger.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
    detach();
    detachStranger();
  } finally {
    await visitorContext.close();
    await strangerContext.close();
    await signInContext.close();
  }
});

test('a visitor follows links to the notebook’s own notes without losing its key', async ({ page, browser, contextOptions }) => {
  const id = await createUserNotebook(page, 'Link plan', '- Day one\n- Day two\n    - Alfama\n');
  const document = await (await page.request.get(`/api/notes/${encodeURIComponent(`${id}/README.md`)}`)).json() as { children: Array<{ ref: string; text: string }> };
  const dayTwo = document.children.find(({ text }) => text === 'Day two')!.ref;
  // A note link saves as its route and opens from the file as a generic link.
  await callNotes(page, [{ op: 'insert', parent: `${id}/README.md`, markdown: `- See [saved link](/n/${dayTwo})` }]);
  await page.goto(`/n/${id}`);
  await ensureReady(page);
  await setCaretAtText(page, 'Day one', Number.POSITIVE_INFINITY);
  await page.keyboard.type(' @Day two');
  await page.keyboard.press('Enter');
  const { key } = await setUserNotebookLink(page, id, 'view');

  const visitorContext = await browser.newContext(contextOptions);
  try {
    const visitor = await visitorContext.newPage();
    const detach = attachPageGuards(visitor);
    await visitor.goto(`/n/${id}#key=${key}`);
    const outline = visitor.getByRole('textbox', { name: 'Outline' });

    for (const name of ['Day two', 'saved link']) {
      const link = outline.getByRole('link', { name, exact: true });
      await link.click();
      await expect(visitor).toHaveURL(`/n/${dayTwo}#key=${key}`);
      await expect(zoomRoot(visitor)).toHaveText('Day two');
      await visitor.goBack();
      await expect(visitor).toHaveURL(`/n/${id}#key=${key}`);

      const openedPromise = visitorContext.waitForEvent('page');
      await link.click({ modifiers: ['ControlOrMeta'] });
      const opened = await openedPromise;
      await expect(opened).toHaveURL(`/n/${dayTwo}#key=${key}`);
      await expect(noteRow(opened, 'Alfama')).toBeVisible();
      await opened.close();
    }
    detach();
  } finally {
    await visitorContext.close();
  }
});
