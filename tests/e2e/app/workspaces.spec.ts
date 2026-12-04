import type { Page } from '@playwright/test';
import { expect, setExpectedConsoleIssues, test } from '#e2e/fixtures';
import { createDocumentPath } from '#document-routes';
import type { components } from '#platform/http/api-schema';
import { ensureReady } from '../editor/_support/bridge';
import { clearZoom, noteRow, setCaretAtText, zoomBreadcrumbs } from '../editor/_support/locators';
import { openNoteMenu } from '../editor/_support/menu';

async function accountWorkspaces(page: Page): Promise<Array<{ ref: string; text: string }>> {
  return ((await (await page.request.get('/api/notes/me')).json()) as { children: Array<{ ref: string; text: string }> }).children;
}

async function workspaceRef(page: Page, name: string): Promise<string> {
  return (await accountWorkspaces(page)).find(({ text }) => text === name)!.ref;
}

async function readme(page: Page, workspace: string): Promise<string> {
  const read = await (await page.request.get(`/api/notes/${encodeURIComponent(`${workspace}/README.md`)}?content=true`)).json() as { content?: string };
  return read.content ?? '';
}

async function openWorkspace(page: Page, name: string) {
  await page.goto('/');
  await page.getByRole('group', { name: 'Current Server', exact: true }).getByRole('button', { name, exact: true }).click();
  const outline = page.getByRole('textbox', { name: 'Outline' });
  await expect(outline).toHaveAttribute('contenteditable', 'true');
  await ensureReady(page);
  return outline;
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
  const workspace = await workspaceRef(page, 'Lisbon trip');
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
  expect((await accountWorkspaces(page)).map(({ text }) => text)).toEqual(['New Document']);
});

test('a workspace opens at its URL, and a note in it at its zoom URL', async ({ page }) => {
  const created = await call(page, [{ op: 'insert', parent: 'me', kind: 'workspace', text: 'Lisbon', content: '- Day one\n    - Alfama\n- Day two\n' }]);
  const workspace = String(created.results[0]!.ref);
  await openWorkspace(page, 'Lisbon');
  await expect(page).toHaveURL(createDocumentPath(workspace));

  const menu = await openNoteMenu(page, 'Day one');
  await menu.item('zoom').click();
  await expect(page).toHaveURL(new RegExp(`${createDocumentPath(workspace)}_\\w+$`, 'u'));
  const current = zoomBreadcrumbs(page).locator('[aria-current="page"]');
  await expect(current).toHaveText('Day one');
  await page.reload();
  await expect(current).toHaveText('Day one');
  await expect(noteRow(page, 'Alfama')).toBeVisible();
  await expect(noteRow(page, 'Day two')).toBeHidden();

  await clearZoom(page);
  await expect(page).toHaveURL(createDocumentPath(workspace));
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('button', { name: 'Home' }).click();
  await expect(page).toHaveURL('/');
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Lisbon', level: 1 })).toBeVisible();
});

test('a workspace document searches its notes, then on Cmd/Ctrl+K the names of other workspaces', async ({ page }) => {
  const created = await call(page, [
    { op: 'insert', parent: 'me', kind: 'workspace', text: 'Porto', content: '- Day one\n    - Ribeira\n- Day two\n' },
    { op: 'insert', parent: 'me', kind: 'workspace', text: 'Porto wine tour' },
  ]);
  const workspace = String(created.results[0]!.ref);
  const other = String(created.results[1]!.ref);
  const outline = await openWorkspace(page, 'Porto');
  await page.getByRole('button', { name: 'Keyboard reference' }).click();
  await expect(page.getByRole('dialog', { name: 'Keyboard reference' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(outline).toBeFocused();
  const sourceToggle = page.getByRole('button', { name: 'Markdown source' });
  await sourceToggle.click();
  const source = page.locator('.workspace-document-source');
  await expect(source).toBeVisible();

  await page.keyboard.press('ControlOrMeta+f');
  const search = page.getByRole('combobox', { name: 'Search document' });
  await expect(search).toBeFocused();
  await expect(source).toBeHidden();
  await expect(sourceToggle).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(outline).toBeFocused();
  await expect(source).toBeVisible();

  await page.keyboard.press('ControlOrMeta+f');
  await expect(search).toBeFocused();
  await page.keyboard.type('ribeira');
  await expect(page.locator('[data-search-result-item]')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`${createDocumentPath(workspace)}_\\w+$`, 'u'));
  await expect(zoomBreadcrumbs(page).locator('[aria-current="page"]')).toHaveText('Ribeira');

  await outline.focus();
  await page.keyboard.press('ControlOrMeta+K');
  await expect(search).toBeFocused();
  await page.keyboard.type('porto');
  await expect(page.locator('[data-search-result-item]')).toHaveText(['Porto wine tourWorkspace']);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(createDocumentPath(other));
  await expect(page.getByRole('heading', { name: 'Porto wine tour', level: 1 })).toBeVisible();
  await expect(outline).toBeFocused();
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
  const connections: Array<{ close: () => Promise<void> }> = [];
  await page.routeWebSocket('**/collaboration', (socket) => {
    if (!reachable) {
      void socket.close({ code: 1000, reason: 'unreachable' });
      return;
    }
    connections.push(socket, socket.connectToServer());
  });
  await page.goto('/');
  const currentServer = page.getByRole('group', { name: 'Current Server', exact: true });
  await currentServer.getByRole('button', { name: 'Offline', exact: true }).click();
  await expect(noteRow(page, 'a')).toHaveCount(1);
  await ensureReady(page);

  reachable = false;
  for (const connection of connections.splice(0)) await connection.close();
  await setCaretAtText(page, 'a', Number.POSITIVE_INFINITY);
  await page.keyboard.type(' typed offline');
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('button', { name: 'Home' }).click();
  await currentServer.getByRole('button', { name: 'Offline', exact: true }).click();
  await expect(noteRow(page, 'a typed offline')).toHaveCount(1);

  reachable = true;
  await page.evaluate(() => globalThis.dispatchEvent(new Event('online')));
  await expect.poll(() => readme(page, workspace), { timeout: 30_000 }).toBe('- a typed offline\n');
});

test('the Markdown source pane follows the outline and edits it', async ({ page }) => {
  await call(page, [{ op: 'insert', parent: 'me', kind: 'workspace', text: 'Source', content: '- Flights\n' }]);
  const workspace = await workspaceRef(page, 'Source');
  const outline = await openWorkspace(page, 'Source');

  await page.getByRole('button', { name: 'Markdown source', exact: true }).click();
  const source = page.getByRole('textbox', { name: 'Markdown' });
  await expect(source).toHaveText('- Flights');

  await outline.locator('li.list-item').filter({ hasText: 'Flights' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' to Lisbon');
  await expect(source).toHaveText('- Flights to Lisbon');

  await source.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText('\n- [ ] Hotel');
  await expect(outline.locator('li.list-item').filter({ hasText: 'Hotel' })).toHaveAttribute('aria-checked', 'false');
  // The hub saves up to five seconds after an edit, then Django commits the file.
  await expect.poll(() => readme(page, workspace), { timeout: 15_000 }).toBe('- Flights to Lisbon\n- [ ] Hotel\n');
});

test('the Markdown source pane keeps written IDs and applies typing when closed', async ({ page }) => {
  await call(page, [{ op: 'insert', parent: 'me', kind: 'workspace', text: 'IDs', content: '- Flights\n- Hotel\n' }]);
  const workspace = await workspaceRef(page, 'IDs');
  const outline = await openWorkspace(page, 'IDs');
  const toggle = page.getByRole('button', { name: 'Markdown source', exact: true });
  await toggle.click();
  const source = page.getByRole('textbox', { name: 'Markdown' });
  await expect(source).toContainText('- Hotel');

  await source.click();
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.press('End');
  await page.keyboard.insertText('\n    - id:: k3x9');
  await expect.poll(() => readme(page, workspace), { timeout: 15_000 }).toBe('- Flights\n    - id:: k3x9\n- Hotel\n');

  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.insertText('- Flights\n- Hotel');
  await expect(page.getByRole('alert')).toContainText('k3x9');

  await page.keyboard.press('ControlOrMeta+Z');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText('\n- Car');
  await toggle.click();
  await expect(outline.locator('li.list-item').filter({ hasText: 'Car' })).toHaveCount(1);
});

test('the Markdown source pane edits a document with bodies', async ({ page }) => {
  await call(page, [{
    op: 'insert', parent: 'me', kind: 'workspace', text: 'Bodies',
    content: '# Trip\n\nFour **days**, see [map](https://example.com).\n\n1. Alfama\n2. Belém\n- [x] Book flights\n',
  }]);
  const outline = await openWorkspace(page, 'Bodies');

  await page.getByRole('button', { name: 'Markdown source', exact: true }).click();
  const source = page.getByRole('textbox', { name: 'Markdown' });
  await expect(source).toContainText('Four **days**');
  await expect(source).toHaveAttribute('contenteditable', 'true');
  await expect(page.getByRole('alert')).toHaveCount(0);

  await source.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText('\n- Taxi');
  const note = (text: string) => outline.locator('li.list-item:not(.list-nested-item)').filter({ hasText: text });
  await expect(note('Taxi')).toHaveCount(1);
  await expect(note('Four days')).toHaveAttribute('data-marker', 'block');
});

test('the Markdown source pane keeps a collaborator\'s structural change', async ({ page }) => {
  await call(page, [{ op: 'insert', parent: 'me', kind: 'workspace', text: 'Shared', content: '- One\n- Two\n- Three\n' }]);
  const outline = await openWorkspace(page, 'Shared');
  await page.getByRole('button', { name: 'Markdown source', exact: true }).click();
  const source = page.getByRole('textbox', { name: 'Markdown' });
  const sourceLines = () => page.locator('.markdown-source .cm-line').allTextContents();
  await expect.poll(sourceLines).toEqual(['- One', '- Two', '- Three', '']);
  const collaborator = await page.context().newPage();
  const collaboratorOutline = await openWorkspace(collaborator, 'Shared');

  // The source's apply waits until the collaborator's change has reached this tab.
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/text-format/read', async (route) => {
    await released;
    await route.continue();
  });
  await source.click();
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.press('End');
  await page.keyboard.insertText(' edited');
  await collaboratorOutline.locator('li.list-item').filter({ hasText: 'Three' }).click();
  await collaborator.keyboard.press('Tab');
  const nestedThree = outline.locator('li.list-nested-item li.list-item').filter({ hasText: 'Three' });
  await expect(nestedThree).toHaveCount(1);
  release();

  await expect(outline.locator('li.list-item').filter({ hasText: 'One edited' })).toHaveCount(1);
  await expect(nestedThree).toHaveCount(1);
  await expect(source).toBeFocused();
  await expect.poll(sourceLines).toEqual(['- One edited', '- Two', '    - Three', '']);
});

test('the Markdown source pane keeps a note it edits folded', async ({ page }) => {
  await call(page, [{ op: 'insert', parent: 'me', kind: 'workspace', text: 'Folds', content: '- Trip\n    - Day one\n- Flights\n' }]);
  const outline = await openWorkspace(page, 'Folds');
  await setCaretAtText(page, 'Trip', 0);
  const menu = await openNoteMenu(page, 'Trip', { anchor: 'caret', openMethod: 'shortcut' });
  await menu.pressShortcut('f');
  await menu.expectClosed();
  const trip = outline.locator('li.list-item:not(.list-nested-item)').filter({ hasText: 'Trip' }).first();
  await expect(trip).toHaveAttribute('data-folded', 'true');

  await page.getByRole('button', { name: 'Markdown source', exact: true }).click();
  const source = page.getByRole('textbox', { name: 'Markdown' });
  await expect(source).toContainText('- Flights');
  await source.click();
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.press('End');
  await page.keyboard.insertText(' to Lisbon');
  await expect(trip).toContainText('Trip to Lisbon');
  await expect(trip).toHaveAttribute('data-folded', 'true');
});

test('the Markdown source pane retries loading the file at the next outline edit', async ({ page }) => {
  await call(page, [{ op: 'insert', parent: 'me', kind: 'workspace', text: 'Retry', content: '- Flights\n' }]);
  const outline = await openWorkspace(page, 'Retry');
  await page.route(/README\.md/, (route) => route.abort(), { times: 1 });
  setExpectedConsoleIssues(page, ['net::ERR_FAILED'], { mode: 'contains' });
  await page.getByRole('button', { name: 'Markdown source', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Markdown source' }).getByRole('status')).toContainText('Could not load');

  await outline.locator('li.list-item').filter({ hasText: 'Flights' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' to Lisbon');
  await expect(page.getByRole('textbox', { name: 'Markdown' })).toHaveText('- Flights to Lisbon');
});
