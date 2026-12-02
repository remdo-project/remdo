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

test('the Markdown source pane follows the outline and edits it', async ({ page }) => {
  await call(page, [{ op: 'insert', parent: 'me', kind: 'workspace', text: 'Source', content: '- Flights\n' }]);
  const workspace = (await accountWorkspaces(page))[0]!.ref;
  await page.goto('/');
  await page.getByRole('group', { name: 'Current Server', exact: true }).getByRole('button', { name: 'Source', exact: true }).click();
  const outline = page.getByRole('textbox', { name: 'Outline' });
  await expect(outline).toHaveAttribute('contenteditable', 'true');
  await ensureReady(page);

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
  const workspace = (await accountWorkspaces(page))[0]!.ref;
  await page.goto('/');
  await page.getByRole('group', { name: 'Current Server', exact: true }).getByRole('button', { name: 'IDs', exact: true }).click();
  const outline = page.getByRole('textbox', { name: 'Outline' });
  await expect(outline).toHaveAttribute('contenteditable', 'true');
  await ensureReady(page);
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
  await page.goto('/');
  await page.getByRole('group', { name: 'Current Server', exact: true }).getByRole('button', { name: 'Bodies', exact: true }).click();
  const outline = page.getByRole('textbox', { name: 'Outline' });
  await expect(outline).toHaveAttribute('contenteditable', 'true');
  await ensureReady(page);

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
  const open = async (tab: Page) => {
    await tab.goto('/');
    await tab.getByRole('group', { name: 'Current Server', exact: true }).getByRole('button', { name: 'Shared', exact: true }).click();
    await expect(tab.getByRole('textbox', { name: 'Outline' })).toHaveAttribute('contenteditable', 'true');
    await ensureReady(tab);
  };
  await open(page);
  await page.getByRole('button', { name: 'Markdown source', exact: true }).click();
  const source = page.getByRole('textbox', { name: 'Markdown' });
  const sourceLines = () => page.locator('.markdown-source .cm-line').allTextContents();
  await expect.poll(sourceLines).toEqual(['- One', '- Two', '- Three', '']);
  const collaborator = await page.context().newPage();
  await open(collaborator);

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
  await collaborator.getByRole('textbox', { name: 'Outline' }).locator('li.list-item').filter({ hasText: 'Three' }).click();
  await collaborator.keyboard.press('Tab');
  const outline = page.getByRole('textbox', { name: 'Outline' });
  const nestedThree = outline.locator('li.list-nested-item li.list-item').filter({ hasText: 'Three' });
  await expect(nestedThree).toHaveCount(1);
  release();

  await expect(outline.locator('li.list-item').filter({ hasText: 'One edited' })).toHaveCount(1);
  await expect(nestedThree).toHaveCount(1);
  await expect(source).toBeFocused();
  await expect.poll(sourceLines).toEqual(['- One edited', '- Two', '    - Three', '']);
});
