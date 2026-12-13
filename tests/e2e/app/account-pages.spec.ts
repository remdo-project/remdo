import { expect, guardedTest as test, allowUnauthorizedNetwork, setExpectedConsoleIssues, signOutFromHeader } from '#e2e/fixtures';
import { createTestAuthAccount } from '#tests-common/auth-account';
import { provisionDjangoUser } from '../../../tools/lib/django-user';
import { createAuthenticatedContext } from '../_support/auth-context';
import { createUserNotebook } from '../_support/documents';
import type { Page } from '@playwright/test';

// Colors follow each surface's palette, so only typography and control
// geometry are compared between the Django sign-in and the app's signed-out screen.
async function sharedSignIn(page: Page) {
  // The preceding submit can leave the pointer over a different control after navigation.
  await page.mouse.move(0, 0);
  // The stylesheet must apply before the page is read, or unstyled defaults pass.
  await expect(page.locator('body')).toHaveCSS('margin', '0px');
  await expect(page.getByText('Sign in to access your documents.')).toBeVisible();
  const main = page.getByRole('main');
  return {
    title: await page.getByRole('heading', { level: 1 }).innerText(),
    links: await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: /^(Blog|About|Sign in)$/u }).filter({ visible: true }).allInnerTexts(),
    titleStyle: await main.getByRole('heading', { level: 1 }).evaluate((element) => {
      const style = getComputedStyle(element);
      return [style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight, style.letterSpacing];
    }),
    actionStyle: await main.locator('button, a').filter({ hasText: /^\s*Sign in\s*$/u }).evaluate((element) => {
      const style = getComputedStyle(element);
      return [Math.round(element.getBoundingClientRect().height), style.borderTopWidth, style.borderRadius, style.fontSize, style.fontWeight, style.backgroundColor];
    }),
  };
}

// Use the actual native form so redirect and browser-storage behavior are covered together.
for (const width of [1280, 390]) {
  test(`native sign-in preserves a document target, logout, and account isolation at ${width}px`, async ({ browser, contextOptions, page }) => {
    // Two accounts and two sign-ins that each cold-load the app.
    test.slow();
    await page.setViewportSize({ width, height: 900 });
    const alice = createTestAuthAccount();
    const bob = createTestAuthAccount();
    const [, aliceContext] = await Promise.all([
      provisionDjangoUser(bob),
      createAuthenticatedContext(browser, contextOptions, alice),
    ]);
    const id = await createUserNotebook(aliceContext, 'Alice private document');
    await aliceContext.close();
    await page.goto(`/n/${id}`);
    await page.waitForURL(/\/accounts\/login\//u);
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Sign in', exact: true }).click();
    const loginShared = await sharedSignIn(page);
    await page.getByLabel('Email:', { exact: true }).fill(alice.email);
    await page.getByLabel('Password:', { exact: true }).fill('wrong-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByText('The email address and/or password you specified are not correct.')).toBeVisible();
    await page.getByLabel('Password:', { exact: true }).fill(alice.password);
    let revocationHeld = false;
    await page.route('**/api/auth/browser/v1/auth/session', async (route) => {
      if (route.request().method() !== 'DELETE' || revocationHeld) return route.continue();
      revocationHeld = true;
      expect(await page.locator('.editor-input').count()).toBe(0);
      const response = await route.fetch();
      await route.fulfill({ response });
    });
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(new RegExp(`/n/${id}$`, 'u'));
    // Signing in leaves the login page, so the editor follows a cold SPA load.
    await expect(page.locator('.editor-input')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.collab-status')).toHaveAttribute('aria-label', 'Notebook status. Saved');

    // Model another account's unsaved edits to exercise explicit discard on logout.
    await page.evaluate(() => localStorage.setItem('remdo-unsynced:previous-account:notebook%3Aold:closed-tab', '1'));
    allowUnauthorizedNetwork(page);
    await page.getByRole('link', { name: 'Logout', exact: true }).click();
    await page.getByRole('button', { name: 'Discard changes and sign out', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('You’re signed out');
    expect(await sharedSignIn(page)).toEqual(loginShared);
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Sign in', exact: true }).click();
    await page.getByLabel('Email:', { exact: true }).fill(bob.email);
    await page.getByLabel('Password:', { exact: true }).fill(bob.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL('/');
    // Signing in as the second account cold-loads the app shell again.
    await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible({ timeout: 15_000 });
    // Anchor on Bob's own starter notebook so the listing has resolved; the
    // heading alone renders before it, making the absence check vacuous.
    await expect(
      page.getByRole('list', { name: 'Notebooks', exact: true })
        .getByRole('button', { name: 'My notebook', exact: true }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Alice private document', exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('remdo-pending-sign-out'))).toBeNull();
    await page.goto('/about/');
    await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('link').filter({ visible: true })).toHaveText(width < 768 ? ['Blog', 'Logout'] : ['Blog', 'About', 'Logout']);
  });
}

test('a one-time token can be copied or selected manually without announcing its value', async ({ browser, contextOptions }) => {
  const context = await createAuthenticatedContext(browser, contextOptions);
  try {
    const page = await context.newPage();
    await page.goto('/accounts/apps-and-tokens/');
    await page.getByRole('button', { name: 'Create token' }).click();
    const field = page.getByRole('textbox', { name: 'Your new token' });
    await expect(field).toHaveAccessibleDescription(/Paste it when Git asks for a password/u);
    expect(await field.evaluate(node => Boolean(node.closest('[aria-live], [role="status"], [role="alert"]')))).toBe(false);

    for (const available of [false, true]) {
      await page.evaluate(enabled => Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async () => { if (!enabled) throw new DOMException('Unavailable', 'NotAllowedError'); } },
      }), available);
      await page.getByRole('button', { name: 'Copy', exact: true }).click();
      if (available) {
        await expect(page.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
        await expect(page.locator('#token-result')).toHaveText('Copied to clipboard.');
      } else {
        await expect(page.locator('#token-result')).toContainText('Copy command');
        await expect(field).toBeFocused();
        expect(await field.evaluate((node: HTMLInputElement) => node.selectionEnd! - node.selectionStart! === node.value.length)).toBe(true);
      }
    }
    await page.reload();
    await expect(field).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('native sign-in accepts an existing admin session from another tab', async ({ page, context }) => {
  const account = createTestAuthAccount();
  await provisionDjangoUser({ ...account, admin: true });
  await page.goto('/accounts/login/?next=%2F');
  const admin = await context.newPage();
  await admin.goto('/admin/');
  await admin.getByLabel('Email:', { exact: true }).fill(account.email);
  await admin.getByLabel('Password:', { exact: true }).fill(account.password);
  await admin.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(admin.getByRole('heading', { name: 'Site administration' })).toBeVisible();
  // Django rotates the CSRF token at login; reload the old form to reuse the session.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible({ timeout: 15_000 });
  await admin.close();
});

test('admin sign-in supersedes an unfinished logout in another tab', async ({ page, context }) => {
  const previous = createTestAuthAccount();
  const administrator = createTestAuthAccount();
  await provisionDjangoUser(previous);
  await provisionDjangoUser({ ...administrator, admin: true });
  await page.goto('/accounts/login/');
  await page.getByLabel('Email:', { exact: true }).fill(previous.email);
  await page.getByLabel('Password:', { exact: true }).fill(previous.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL('/');
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible({ timeout: 15_000 });
  setExpectedConsoleIssues(page, ['net::ERR_FAILED'], { mode: 'allowContains' });
  await page.route('**/api/auth/browser/v1/auth/session', async (route) => {
    if (route.request().method() === 'DELETE') {
      // Revocation succeeds, but its lost response leaves this device's logout
      // pending. The next admin visit can authenticate through shared sign-in.
      await route.fetch();
      return route.abort('failed');
    }
    return route.continue();
  });
  await signOutFromHeader(page);
  const pendingNotice = page.getByText('Local data cleared. Signing in finishes signing out first.');
  await expect(pendingNotice).toBeVisible();
  await page.unroute('**/api/auth/browser/v1/auth/session');
  const revocations: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'DELETE') revocations.push(request.url());
  });

  const admin = await context.newPage();
  await admin.goto('/admin/login/?next=/admin/accounts/user/');
  await admin.getByLabel('Email:', { exact: true }).fill(administrator.email);
  await admin.getByLabel('Password:', { exact: true }).fill(administrator.password);
  await admin.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(admin).toHaveURL(/\/admin\/accounts\/user\/$/u);
  expect(await admin.evaluate(() => localStorage.getItem('remdo-pending-sign-out'))).toBeNull();
  // The storage event clears the old tab's pending state without sending its
  // stale revocation.
  await expect(pendingNotice).toHaveCount(0);
  expect(revocations).toEqual([]);
  const session = await context.request.get('/api/auth/browser/v1/auth/session');
  expect(session.status()).toBe(200);
  expect((await session.json()).data.user.email).toBe(administrator.email);
  await admin.reload();
  await expect(admin).toHaveURL(/\/admin\/accounts\/user\/$/u);
  await admin.close();
});
