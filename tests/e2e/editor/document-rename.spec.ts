import { expect, isolatedTest as test } from '#editor/fixtures';
import { editorLocator, homeView, homeZoomBreadcrumb, noteRow } from '#editor/locators';
import { setExpectedConsoleIssues } from '#e2e/fixtures';
import { callNotes } from '../_support/documents';
import { waitForSynced } from './_support/bridge';

test.describe('Document rename', () => {
  test.describe('pointing at the title', () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

    for (const gesture of ['click', 'tap'] as const) {
      test(`inserts at the first ${gesture} in a wrapped title`, async ({ page, editor }) => {
        await editor.load('basic');
        const original = 'Summer plans for a weekend on the coast and a 🚂  trip home';
        await callNotes(page, [{ op: 'setText', target: editor.docId, text: original }]);
        const title = page.getByRole('button', { name: /Rename notebook: Summer plans/u });
        await title.scrollIntoViewIfNeeded();
        const point = await title.evaluate((button) => {
          const text = button.firstChild!;
          const start = text.textContent!.indexOf('trip');
          const range = document.createRange();
          range.setStart(text, start);
          range.setEnd(text, start + 1);
          const rect = range.getBoundingClientRect();
          return { x: rect.left + 1, y: rect.top + rect.height / 2 };
        });
        if (gesture === 'click') await page.mouse.click(point.x, point.y);
        else await page.touchscreen.tap(point.x, point.y);
        const field = page.getByRole('textbox', { name: 'Notebook name' });
        await expect(field).toBeFocused();
        await page.keyboard.insertText('rail ');
        await expect(field).toHaveValue(original.replace('trip', 'rail trip'));
      });
    }
  });

  test('underlines the title for keyboard focus and uses a bare caret field for editing', async ({ page, editor }) => {
    await editor.load('basic');
    const title = page.getByRole('button', { name: /^Rename notebook:/u });
    await title.hover();
    await expect(title).toHaveCSS('cursor', 'text');
    await expect(title).toHaveCSS('text-decoration-line', 'none');
    await expect(title).toHaveCSS('outline-style', 'none');

    await page.getByRole('button', { name: /^Actions for/u }).focus();
    await page.keyboard.press('Tab');
    await expect(title).toBeFocused();
    await expect(title).toHaveCSS('text-decoration-line', 'underline');
    await title.press('Enter');
    const field = page.getByRole('textbox', { name: 'Notebook name' });
    await expect(field).toBeFocused();
    await page.keyboard.insertText('Replacement');
    await expect(field).toHaveValue('Replacement');
    await expect(field).toHaveCSS('outline-style', 'none');
    await expect(field).toHaveCSS('border-top-style', 'none');

    await page.emulateMedia({ forcedColors: 'active' });
    await expect(field).toHaveCSS('outline-style', 'solid');
  });

  test('saves on clicking into a note and keeps the clicked caret', async ({ page, editor }) => {
    await editor.load('basic');
    await page.getByRole('button', { name: 'Rename notebook' }).click();
    const name = page.getByRole('textbox', { name: 'Notebook name' });
    await name.fill('  Camping  gear  ');
    const note = noteRow(page, 'note2').getByText('note2', { exact: true });
    await note.click({ position: { x: 1, y: 8 } });
    await expect(page.getByRole('heading', { name: 'Camping gear' })).toBeVisible();
    await expect(editorLocator(page).getByRole('textbox', { name: 'Outline' })).toBeFocused();
    await page.keyboard.type('Tent ');
    await expect(noteRow(page, 'Tent note2')).toBeVisible();
  });

  test('finishes one pending rename before opening Home', async ({ page, editor }) => {
    await editor.load('basic');
    let release!: () => void;
    const write = new Promise<void>((resolve) => { release = resolve; });
    let submissions = 0;
    await page.route('**/api/notes', async (route) => {
      submissions++;
      await write;
      await route.continue();
    });
    const name = page.getByRole('textbox', { name: 'Notebook name' });
    await page.getByRole('button', { name: 'Rename notebook' }).click();
    await name.fill('Weekend');
    await homeZoomBreadcrumb(page).click();
    try {
      await expect(name).toHaveAttribute('readonly', '');
    } finally {
      release();
    }
    await expect(homeView(page).getByRole('button', { name: 'Weekend', exact: true })).toBeVisible();
    expect(submissions).toBe(1);
  });

  test('retains the unsaved title on a failed click-away and retries in place', async ({ page, editor }) => {
    await editor.load('basic');
    await page.getByRole('button', { name: 'Rename notebook' }).click();
    const name = page.getByRole('textbox', { name: 'Notebook name' });
    await name.fill('Weekend');
    await page.route('**/api/notes', (route) => route.abort(), { times: 1 });
    setExpectedConsoleIssues(page, ['net::ERR_FAILED'], { mode: 'contains' });
    await homeZoomBreadcrumb(page).click();
    await expect(page.getByRole('alert')).toHaveText('Name wasn’t saved.');
    await expect(name).toHaveValue('Weekend');
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByRole('heading', { name: 'Weekend' })).toBeVisible();
  });

  test('lets a pointer user discard a blank title after validation', async ({ page, editor }) => {
    await editor.load('basic');
    const heading = page.getByRole('heading', { level: 1 });
    const openingName = await heading.innerText();
    await heading.getByRole('button').click();
    const name = page.getByRole('textbox', { name: 'Notebook name' });
    await name.fill('   ');
    await noteRow(page, 'note2').click();
    await expect(page.getByRole('alert')).toHaveText('Enter a notebook name.');
    await page.getByRole('button', { name: 'Discard' }).click();
    await expect(name).toHaveCount(0);
    await expect(heading).toHaveText(openingName);
  });

  test('leaves a notebook deleted from its header while an invalid title is open', async ({ page, editor }) => {
    await editor.load('basic');
    await page.getByRole('button', { name: 'Rename notebook' }).click();
    await page.getByRole('textbox', { name: 'Notebook name' }).fill('');
    await page.getByRole('button', { name: /^Actions for/u }).click();
    await expect(page.getByRole('alert')).toHaveText('Enter a notebook name.');
    await page.getByRole('menuitem', { name: 'Delete…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
    await expect(page).toHaveURL('/');
  });

  test('keeps a local draft through a remote rename and reveals the latest name on Escape', async ({ page, editor }) => {
    await editor.load('basic');
    const trigger = page.getByRole('button', { name: 'Rename notebook' });
    await trigger.press('Enter');
    const name = page.getByRole('textbox', { name: 'Notebook name' });
    await name.fill('Local draft');
    await callNotes(page, [{ op: 'setText', target: editor.docId, text: 'Renamed elsewhere' }]);
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Renamed elsewhere');
    await expect(name).toHaveValue('Local draft');
    await name.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(page.getByRole('heading', { name: 'Renamed elsewhere' })).toBeVisible();
  });

  test('renames from a Home row without opening the document or changing its outline', async ({ page, editor }) => {
    await editor.load('tree');
    const originalOutline = await editor.getEditorState();
    await page.getByRole('heading', { level: 1 }).hover();
    await page.getByRole('button', { name: /^Actions for/u }).click();
    const headerMenu = page.getByRole('menu');
    await expect(headerMenu).toBeVisible();
    await expect(headerMenu.getByRole('menuitem', { name: 'Rename…' })).toHaveCount(0);
    await headerMenu.getByRole('menuitem', { name: 'Zoom out' }).click();
    await expect(page).toHaveURL('/');

    const row = homeView(page).locator(`[data-home-document-ref="${editor.docId}"]`).locator('..');
    const initialName = await row.locator('[data-home-document-ref]').innerText();
    const trigger = row.getByRole('button', { name: `Actions for ${initialName}` });

    await trigger.focus();
    await trigger.press('Enter');
    await page.getByRole('menuitem', { name: 'Rename…' }).click();
    const input = page.getByRole('textbox', { name: 'Document name' });
    await expect(input).toBeFocused();
    await input.fill('  Renamed  document  ');
    await page.getByRole('button', { name: 'Rename', exact: true }).click();

    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(row.getByRole('button', { name: 'Actions for Renamed document' })).toBeFocused();
    await expect(page).toHaveURL('/');

    await row.locator('[data-home-document-ref]').click();
    await waitForSynced(page);
    expect(await editor.getEditorState()).toEqual(originalOutline);
  });

  test('discards the draft on Escape and restores focus to the invoking button', async ({ page, editor }) => {
    await editor.load('basic');
    await homeZoomBreadcrumb(page).click();

    const row = homeView(page).locator(`[data-home-document-ref="${editor.docId}"]`).locator('..');
    const initialName = await row.locator('[data-home-document-ref]').innerText();
    const trigger = row.getByRole('button', { name: `Actions for ${initialName}` });

    await row.hover();
    await trigger.click();
    await page.getByRole('menuitem', { name: 'Rename…' }).click();
    const input = page.getByRole('textbox', { name: 'Document name' });
    await input.fill('Draft name');
    await input.press('Escape');

    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(row.locator('[data-home-document-ref]')).toHaveText(initialName);
  });

  test('reports a rejected empty name and keeps the dialog open for retry', async ({ page, editor }) => {
    await editor.load('basic');
    await homeZoomBreadcrumb(page).click();

    const row = homeView(page).locator(`[data-home-document-ref="${editor.docId}"]`).locator('..');
    const initialName = await row.locator('[data-home-document-ref]').innerText();
    await row.hover();
    await row.getByRole('button', { name: `Actions for ${initialName}` }).click();
    await page.getByRole('menuitem', { name: 'Rename…' }).click();

    const input = page.getByRole('textbox', { name: 'Document name' });
    await input.fill('   ');
    await input.press('Enter');
    await expect(page.getByRole('alert')).toHaveText('Enter a document name.');

    await input.fill('Second attempt');
    await input.press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(row.locator('[data-home-document-ref]')).toHaveText('Second attempt');
  });
});
