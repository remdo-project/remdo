import type { Page } from '@playwright/test';
import { expect, test } from '#e2e/fixtures';
import type { components } from '#platform/http/api-schema';
import { ensureReady } from '../editor/_support/bridge';

async function accountWorkspaces(page: Page): Promise<Array<{ ref: string }>> {
  return ((await (await page.request.get('/api/notes/me')).json()) as { children: Array<{ ref: string }> }).children;
}

async function readme(page: Page, workspace: string): Promise<string> {
  const read = await (await page.request.get(`/api/notes/${encodeURIComponent(`${workspace}/README.md`)}?content=true`)).json() as { content?: string };
  return read.content ?? '';
}

async function call(
  page: Page,
  operations: Array<components['schemas']['OperationRequest']>,
  expected: Record<string, string | null> = {},
) {
  const response = await page.request.post('/api/notes', { data: { operations, expected, dryRun: false } });
  await expect(response).toBeOK();
  return await response.json() as components['schemas']['CallResult'];
}

test('a workspace opens from Home as its document, saves, renames and deletes', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workspace', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'New workspace' });
  await create.getByRole('textbox', { name: 'Workspace name' }).fill('Lisbon trip');
  await create.getByRole('button', { name: 'Create workspace' }).click();

  await expect(page.getByRole('heading', { name: 'Lisbon trip', level: 1 })).toBeVisible();
  const outline = page.getByRole('textbox', { name: 'Outline' });
  await expect(outline).toHaveAttribute('contenteditable', 'true');
  await ensureReady(page);
  // The caret lands in the outline, as in an editor document.
  await page.keyboard.type('Flights');
  const workspace = (await accountWorkspaces(page))[0]!.ref;
  // The hub saves up to five seconds after an edit, then Django commits the file.
  await expect.poll(() => readme(page, workspace), { timeout: 15_000 }).toBe('- Flights\n');

  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('button', { name: 'Home' }).click();
  const currentServer = page.getByRole('group', { name: 'Current Server', exact: true });
  await currentServer.getByRole('button', { name: 'Lisbon trip', exact: true }).click();
  await expect(outline.locator('li.list-item').filter({ hasText: 'Flights' })).toHaveCount(1);

  await page.getByRole('button', { name: 'Actions for Lisbon trip' }).click();
  await page.getByRole('menuitem', { name: 'Rename…' }).click();
  const rename = page.getByRole('dialog', { name: 'Rename document' });
  await rename.getByRole('textbox').fill('Lisbon 2027');
  await rename.getByRole('button', { name: 'Rename' }).click();
  await expect(page.getByRole('heading', { name: 'Lisbon 2027', level: 1 })).toBeVisible();

  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('button', { name: 'Home' }).click();
  const row = currentServer.getByRole('listitem').filter({ hasText: 'Lisbon 2027' });
  await row.hover();
  await row.getByRole('button', { name: 'Actions for Lisbon 2027' }).click();
  await page.getByRole('menuitem', { name: 'Delete…' }).click();
  await page.getByRole('dialog', { name: 'Delete “Lisbon 2027”?' }).getByRole('button', { name: 'Delete' }).click();

  await expect(currentServer.getByRole('button', { name: 'Lisbon 2027' })).toHaveCount(0);
  expect(await accountWorkspaces(page)).toEqual([]);
});

test('Home follows a workspace made elsewhere', async ({ page }) => {
  await page.goto('/');
  const currentServer = page.getByRole('group', { name: 'Current Server', exact: true });
  await expect(page.getByRole('button', { name: 'New workspace', exact: true })).toBeVisible();

  await call(page, [{ op: 'insert', parent: 'me', kind: 'workspace', text: 'From an agent', content: '- a\n' }]);
  await currentServer.getByRole('button', { name: 'From an agent', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Outline' }).locator('li.list-item').filter({ hasText: 'a' })).toHaveCount(1);
});

test('a workspace document opens as an editable outline of its Markdown', async ({ page }) => {
  await call(page, [{
    op: 'insert', parent: 'me', kind: 'workspace', text: 'Outline',
    content: '# Trip\n\nFour days.\n\n1. Alfama\n2. Belém\n- [x] Book flights\n',
  }]);
  await page.goto('/');
  await page.getByRole('group', { name: 'Current Server', exact: true }).getByRole('button', { name: 'Outline', exact: true }).click();

  const outline = page.getByRole('textbox', { name: 'Outline' });
  await expect(outline).toHaveAttribute('contenteditable', 'true');
  const note = (text: string) => outline.locator('li.list-item:not(.list-nested-item)').filter({ hasText: text }).first();
  await expect(note('Trip')).toHaveAttribute('data-heading-level', '1');
  await expect(note('Four days.')).toHaveAttribute('data-marker', 'block');
  await expect(note('Alfama')).toHaveAttribute('data-number', '1');
  await expect(note('Belém')).toHaveAttribute('data-number', '2');
  await expect(note('Book flights')).toHaveAttribute('data-note-checked', 'true');
  await expect(note('Book flights')).toHaveAttribute('aria-checked', 'true');
});

test('a workspace document keeps what was typed while its room was unreachable and saves it once reachable', async ({ page }) => {
  const created = await call(page, [{ op: 'insert', parent: 'me', kind: 'workspace', text: 'Offline', content: '- a\n' }]);
  const workspace = String(created.results[0]!.ref);
  let reachable = true;
  const sockets: Array<{ close: () => Promise<void> }> = [];
  await page.routeWebSocket('**/collaboration', (socket) => {
    if (!reachable) {
      void socket.close({ code: 1006, reason: 'unreachable' });
      return;
    }
    socket.connectToServer();
    sockets.push(socket);
  });
  await page.goto('/');
  const currentServer = page.getByRole('group', { name: 'Current Server', exact: true });
  const outline = page.getByRole('textbox', { name: 'Outline' });
  await currentServer.getByRole('button', { name: 'Offline', exact: true }).click();
  await expect(outline.locator('li.list-item').filter({ hasText: 'a' })).toHaveCount(1);
  await ensureReady(page);

  reachable = false;
  for (const socket of sockets.splice(0)) await socket.close();
  await outline.locator('li.list-item').filter({ hasText: 'a' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' typed offline');
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('button', { name: 'Home' }).click();
  await currentServer.getByRole('button', { name: 'Offline', exact: true }).click();
  await expect(outline.locator('li.list-item').filter({ hasText: 'a typed offline' })).toHaveCount(1);

  reachable = true;
  await expect.poll(() => readme(page, workspace), { timeout: 30_000 }).toBe('- a typed offline\n');
});
