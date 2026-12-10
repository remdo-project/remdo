import { expect, test, withPageGuards } from '#e2e/fixtures';
import { createAuthenticatedContext } from '../_support/auth-context';
import { ensureReady, waitForSynced } from '../editor/_support/bridge';
import { openNoteMenu } from '../editor/_support/menu';
import { createTestAuthAccount } from '#tests-common/auth-account';

test('places the shared-documents bell and keeps normal link spacing on sign-out', async ({ page }) => {
  await page.goto('/');
  const header = page.getByRole('banner');
  await expect(header.getByRole('button', { name: 'Shared with you', exact: true })).toBeVisible();
  // Lazy development links can move the header between separate measurements.
  const [aboutBounds, bellBounds, logoutBounds] = await header.evaluate(element =>
    ['.site-about', '.shared-documents-button', 'a[href="/sign-out"]'].map(selector => {
      const { left, right } = element.querySelector(selector)!.getBoundingClientRect();
      return { left, right };
    }));
  expect(aboutBounds!.right).toBeLessThanOrEqual(bellBounds!.left);
  expect(bellBounds!.right).toBeLessThanOrEqual(logoutBounds!.left);
  const headerGap = bellBounds!.left - aboutBounds!.right;

  await page.goto('/sign-out');
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Shared with you', exact: true })).toHaveCount(0);
  const [signOutAboutBounds, signOutLogoutBounds] = await header.evaluate(element =>
    ['.site-about', 'a[href="/sign-out"]'].map(selector => {
      const { left, right } = element.querySelector(selector)!.getBoundingClientRect();
      return { left, right };
    }));
  expect(signOutLogoutBounds!.left - signOutAboutBounds!.right).toBeCloseTo(headerGap, 0);
});

test('owner shares a notebook with a local account; the member edits and an unrelated account is refused', async ({ page, browser, contextOptions }, testInfo) => {
  test.slow();
  const recipient = createTestAuthAccount();
  const peerContext = await createAuthenticatedContext(browser, contextOptions, recipient);
  const strangerContext = await createAuthenticatedContext(browser, contextOptions);
  try {
    await page.goto('/');
    await page.getByRole('button', { name: 'New notebook', exact: true }).click();
    const create = page.getByRole('dialog', { name: 'New notebook' });
    await create.getByRole('textbox', { name: 'Notebook name' }).fill('Team plan');
    await create.getByRole('button', { name: 'Create notebook' }).click();
    const editor = page.getByRole('textbox', { name: 'Outline' });
    await expect(editor).toHaveAttribute('contenteditable', 'true');
    await ensureReady(page);
    await page.keyboard.type('Owner content');
    await waitForSynced(page);
    const shareButton = page.getByRole('button', { name: /^Share notebook —/u });
    await expect(shareButton).toHaveAccessibleName('Share notebook — Private · Only you have access');
    await expect.poll(() => shareButton.locator('svg path').first().evaluate(node => getComputedStyle(node).fill)).toBe('none');

    // The toolbar acts on the whole notebook even when a note is zoomed.
    const noteMenu = await openNoteMenu(page, 'Owner content');
    await noteMenu.item('zoom').click();
    await expect(page.locator('.location-header')).toHaveCount(0);
    await expect(shareButton).toHaveText('');
    await shareButton.click();
    const toolbarDialog = page.getByRole('dialog', { name: 'Share “Team plan”', exact: true });
    const emailField = toolbarDialog.getByRole('combobox', { name: 'Add a person by email', exact: true });
    const addAccess = toolbarDialog.getByRole('button', { name: 'Add access', exact: true });
    const addAccessBackground = () => addAccess.evaluate(node => getComputedStyle(node).backgroundColor);
    const initialBackground = await addAccessBackground();
    const closeBackground = await toolbarDialog.getByRole('button', { name: 'Close', exact: true })
      .filter({ hasText: /^Close$/u }).evaluate(node => getComputedStyle(node).backgroundColor);
    expect(initialBackground).not.toBe(closeBackground);
    await expect(toolbarDialog.getByText('Not added yet. Select Add access.')).toHaveCount(0);
    await emailField.fill('sample@example');
    await expect(toolbarDialog.getByRole('alert')).toHaveCount(0);
    await expect(toolbarDialog.locator('.document-share-email svg')).toHaveCount(0);
    await emailField.press('Tab');
    await expect(toolbarDialog.getByRole('alert')).toHaveText('Enter a valid email address.');
    await expect(emailField).toHaveAttribute('aria-invalid', 'true');
    const invalidBorder = await emailField.evaluate(node => getComputedStyle(node).borderColor);
    await emailField.fill(recipient.email);
    await expect(toolbarDialog.getByRole('alert')).toHaveCount(0);
    await expect(emailField).toHaveAccessibleDescription(/Valid email format/u);
    const checkmark = toolbarDialog.locator('.document-share-email svg');
    await expect(checkmark).toBeVisible();
    const validColor = await checkmark.evaluate(node => getComputedStyle(node).stroke);
    await expect(emailField).toHaveCSS('border-color', validColor);
    expect(validColor).not.toBe(invalidBorder);
    await expect(emailField).toHaveCSS('border-top-width', '1px');
    await expect(emailField).toHaveCSS('outline-style', 'none');
    const buttonPosition = await addAccess.boundingBox();
    await emailField.press('Tab');
    await expect(emailField).toHaveAccessibleDescription(/Valid email format/u);
    await expect(emailField).toHaveCSS('border-color', validColor);
    expect((await addAccess.boundingBox())!.y).toBe(buttonPosition!.y);
    await emailField.focus();
    await expect(emailField).toHaveCSS('border-color', validColor);
    await expect(emailField).toHaveCSS('border-top-width', '1px');
    await expect(emailField).toHaveCSS('outline-style', 'none');
    await emailField.fill('not-an-email');
    await addAccess.click();
    await expect(toolbarDialog.getByRole('alert')).toHaveText('Enter a valid email address.');
    await expect(emailField).toBeFocused();
    await expect(toolbarDialog).toBeVisible();
    await emailField.hover();
    await expect.poll(addAccessBackground).toBe(initialBackground);
    await emailField.fill(recipient.email);
    await expect(toolbarDialog.getByRole('alert')).toHaveCount(0);
    await expect(toolbarDialog.getByText('Not added yet. Select Add access.')).toBeVisible();
    await expect.poll(addAccessBackground).toBe(initialBackground);
    await toolbarDialog.getByRole('button', { name: 'Close', exact: true }).filter({ hasText: /^Close$/u }).click();
    await expect(shareButton).toBeFocused();
    await shareButton.click();
    await expect(emailField).toHaveValue('');
    await expect(toolbarDialog.getByText('Not added yet. Select Add access.')).toHaveCount(0);
    await expect(toolbarDialog.getByText('Only you have access.', { exact: true })).toBeVisible();
    await toolbarDialog.getByRole('button', { name: 'Close', exact: true }).filter({ hasText: /^Close$/u }).click();
    await expect(shareButton).toBeFocused();

    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('button', { name: 'Home' }).click();
    const row = page.getByRole('list', { name: 'Notebooks', exact: true })
      .getByRole('listitem').filter({ hasText: 'Team plan' });
    const rowButton = row.getByRole('button', { name: 'Team plan', exact: true });
    await expect(rowButton).toHaveAccessibleDescription('');
    await row.hover();
    await row.getByRole('button', { name: /^Actions for/u }).click();
    await page.getByRole('menuitem', { name: 'Share…' }).click();
    const shareDialog = page.getByRole('dialog', { name: /Share/u });
    await shareDialog.getByLabel(/Add a person by email/u).fill(recipient.email);
    await shareDialog.getByRole('combobox', { name: 'Add a person by email', exact: true }).press('Enter');
    // The member appears without reopening the dialog.
    await expect(shareDialog.getByText(recipient.email, { exact: true })).toBeVisible();
    await expect(shareDialog.getByRole('status')).toHaveText(`${recipient.email} has access. They can edit this notebook. No email was sent.`);
    await shareDialog.getByRole('button', { name: 'Close', exact: true }).filter({ hasText: /^Close$/u }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(rowButton).toHaveAccessibleDescription('Shared by you');
    const sharedMarker = row.getByRole('button', { name: /^Shared by you/u });
    await sharedMarker.click();
    await expect(shareDialog.getByText(recipient.email, { exact: true })).toBeVisible();
    await shareDialog.getByRole('button', { name: 'Close', exact: true }).filter({ hasText: /^Close$/u }).click();
    await expect(sharedMarker).toBeFocused();

    await rowButton.click();
    await ensureReady(page);
    await expect(shareButton).toHaveAccessibleName('Share notebook — Shared by you · 2 people have access');
    await expect.poll(() => shareButton.locator('svg path').first().evaluate(node => getComputedStyle(node).fill)).not.toBe('none');

    const peer = await peerContext.newPage();
    await withPageGuards(peer, async () => {
      await peer.goto('/');
      await expect(peer.getByRole('list', { name: 'Notebooks', exact: true })
        .getByRole('button', { name: 'Team plan', exact: true })).toHaveAccessibleDescription('Shared with you');
      await peer.getByRole('button', { name: 'Shared with you', exact: true }).click();
      const sharedNotebooks = peer.getByRole('dialog', { name: 'Shared with you', exact: true });
      const receivedLink = sharedNotebooks.getByRole('link', { name: /Team plan/u });
      await expect(sharedNotebooks.getByRole('link')).toHaveCount(1);
      await receivedLink.click();
      await expect(sharedNotebooks).toHaveCount(0);
      await expect(peer.getByRole('heading', { name: 'Team plan', level: 1 })).toBeVisible();
      const peerEditor = peer.getByRole('textbox', { name: 'Outline' });
      await ensureReady(peer);
      const peerShareButton = peer.getByRole('button', { name: 'View notebook access — Shared with you · You can edit', exact: true });
      await expect.poll(() => peerShareButton.locator('svg path').first().evaluate(node => getComputedStyle(node).fill)).not.toBe('none');
      await peerShareButton.click();
      const ownAccess = peer.getByRole('dialog', { name: 'Share “Team plan”', exact: true });
      await expect(ownAccess.getByText('Your access', { exact: true })).toBeVisible();
      await expect(ownAccess.getByRole('combobox', { name: 'Add a person by email', exact: true })).toHaveCount(0);
      await expect(ownAccess.getByText(recipient.email, { exact: true })).toHaveCount(0);
      await ownAccess.getByRole('button', { name: 'Close', exact: true }).filter({ hasText: /^Close$/u }).click();
      await expect(peerEditor).toContainText('Owner content');
      await expect(peerEditor).toHaveAttribute('contenteditable', 'true');
      await peerEditor.click();
      await peer.keyboard.press('ControlOrMeta+End');
      await peer.keyboard.type(' and member content');
      await waitForSynced(peer);
      await expect(editor).toContainText('Owner content and member content');

      // The bell opened the notebook at its URL, so returning to that entry reopens it.
      await peer.goto('/sign-out');
      await peer.goBack();
      await expect(peer.getByRole('heading', { name: 'Team plan', level: 1 })).toBeVisible();
    }, testInfo);

    const listing = await strangerContext.request.get('/api/notebooks');
    // Without the status check an error response satisfies the absence assertion.
    expect(listing.status()).toBe(200);
    const account = await page.request.get('/api/notes/me').then(response => response.json()) as { children: { ref: string; text: string }[] };
    const notebookId = account.children.find(({ text }) => text === 'Team plan')!.ref;
    expect((await listing.json() as { id: string }[]).map(({ id }) => id)).not.toContain(notebookId);
    expect((await strangerContext.request.get(`/api/notes/${notebookId}`)).status()).toBe(404);
  } finally {
    await peerContext.close();
    await strangerContext.close();
  }
});

test('a member who can view reads the notebook read-only until the owner lets them edit', async ({ page, browser, contextOptions }, testInfo) => {
  test.slow();
  const recipient = createTestAuthAccount();
  const peerContext = await createAuthenticatedContext(browser, contextOptions, recipient);
  try {
    await page.goto('/');
    await page.getByRole('button', { name: 'New notebook', exact: true }).click();
    const create = page.getByRole('dialog', { name: 'New notebook' });
    await create.getByRole('textbox', { name: 'Notebook name' }).fill('Read plan');
    await create.getByRole('button', { name: 'Create notebook' }).click();
    const editor = page.getByRole('textbox', { name: 'Outline' });
    await expect(editor).toHaveAttribute('contenteditable', 'true');
    await ensureReady(page);
    await page.keyboard.type('Owner content');
    await waitForSynced(page);

    await page.getByRole('button', { name: /^Share notebook —/u }).click();
    const shareDialog = page.getByRole('dialog', { name: 'Share “Read plan”', exact: true });
    await shareDialog.getByRole('combobox', { name: 'Add a person by email', exact: true }).fill(recipient.email);
    await shareDialog.getByRole('button', { name: /Access to give/u }).click();
    await page.getByRole('option', { name: 'Can view', exact: true }).click();
    await shareDialog.getByRole('button', { name: 'Add access', exact: true }).click();
    await expect(shareDialog.getByRole('status')).toHaveText(`${recipient.email} has access. They can view this notebook. No email was sent.`);

    const peer = await peerContext.newPage();
    await withPageGuards(peer, async () => {
      await peer.goto(page.url());
      const peerEditor = peer.getByRole('textbox', { name: 'Outline' });
      await ensureReady(peer);
      await expect(peerEditor).toContainText('Owner content');
      await expect(peerEditor).toHaveAttribute('contenteditable', 'false');
      await expect(peer.getByRole('button', { name: 'View notebook access — Shared with you · You can view', exact: true })).toBeVisible();
      const noteMenu = await openNoteMenu(peer, 'Owner content');
      await expect(noteMenu.itemOrder).toHaveCount(2);
      await expect(noteMenu.item('zoom')).toBeVisible();
      await expect(noteMenu.item('zoom-out')).toBeVisible();
      await noteMenu.close();

      await shareDialog.getByRole('button', { name: /^Can view Access for/u }).click();
      await page.getByRole('option', { name: 'Can edit', exact: true }).click();
      await expect(shareDialog.getByRole('status')).toHaveText(`${recipient.email} can edit this notebook.`);

      await expect(peerEditor).toHaveAttribute('contenteditable', 'true');
      await expect(peer.getByRole('button', { name: 'View notebook access — Shared with you · You can edit', exact: true })).toBeVisible();
      await peerEditor.click();
      await peer.keyboard.press('ControlOrMeta+End');
      await peer.keyboard.type(' and member content');
      await waitForSynced(peer);
      await expect(editor).toContainText('Owner content and member content');
    }, testInfo);
  } finally {
    await peerContext.close();
  }
});

test('sign-out lists a demoted member\'s unsent edits as unsavable without waiting on them', async ({ page, browser, contextOptions }, testInfo) => {
  test.slow();
  const recipient = createTestAuthAccount();
  const peerContext = await createAuthenticatedContext(browser, contextOptions, recipient);
  try {
    await page.goto('/');
    await page.getByRole('button', { name: 'New notebook', exact: true }).click();
    const create = page.getByRole('dialog', { name: 'New notebook' });
    await create.getByRole('textbox', { name: 'Notebook name' }).fill('Demoted plan');
    await create.getByRole('button', { name: 'Create notebook' }).click();
    await expect(page.getByRole('textbox', { name: 'Outline' })).toHaveAttribute('contenteditable', 'true');
    await ensureReady(page);
    await page.keyboard.type('Owner content');
    await waitForSynced(page);

    await page.getByRole('button', { name: /^Share notebook —/u }).click();
    const shareDialog = page.getByRole('dialog', { name: 'Share “Demoted plan”', exact: true });
    await shareDialog.getByRole('combobox', { name: 'Add a person by email', exact: true }).fill(recipient.email);
    await shareDialog.getByRole('button', { name: /Access to give/u }).click();
    await page.getByRole('option', { name: 'Can edit', exact: true }).click();
    await shareDialog.getByRole('button', { name: 'Add access', exact: true }).click();
    await expect(shareDialog.getByRole('status')).toContainText(`${recipient.email} has access.`);

    const peer = await peerContext.newPage();
    const silenced = new Set<unknown>();
    const open: unknown[] = [];
    await peer.routeWebSocket('**/collaboration', (socket) => {
      open.push(socket);
      const hub = socket.connectToServer();
      socket.onMessage((frame) => {
        if (!silenced.has(socket)) hub.send(frame);
      });
    });
    await withPageGuards(peer, async () => {
      await peer.goto(page.url());
      const peerEditor = peer.getByRole('textbox', { name: 'Outline' });
      await ensureReady(peer);
      await expect(peerEditor).toHaveAttribute('contenteditable', 'true');
      for (const socket of open) silenced.add(socket);
      await peerEditor.click();
      await peer.keyboard.press('ControlOrMeta+End');
      await peer.keyboard.type(' and unsent member content');

      await shareDialog.getByRole('button', { name: /^Can edit Access for/u }).click();
      await page.getByRole('option', { name: 'Can view', exact: true }).click();
      await expect(peerEditor).toHaveAttribute('contenteditable', 'false');

      await peer.getByRole('link', { name: 'Logout', exact: true }).click();
      // Well inside the sign-out save's 15-second budget: a read-only connection is known at once.
      await expect(peer.getByRole('status')).toContainText('Not saved · it can\'t be opened', { timeout: 5000 });
      await expect(peer.getByRole('button', { name: 'Try again', exact: true })).toHaveCount(0);
    }, testInfo);
  } finally {
    await peerContext.close();
  }
});
