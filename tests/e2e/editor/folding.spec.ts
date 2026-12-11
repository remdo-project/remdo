import { expect, test } from '#editor/fixtures';
import { editorLocator, noteRow, setCaretAtText } from '#editor/locators';
import { openNoteMenu } from './_support/menu';

test.describe('Folding', () => {
  test('checking folds only the completed branch and undo restores its previous layout', async ({ page, editor }) => {
    await editor.load('tree-complex');
    const parent = noteRow(page, 'note1');
    const child = noteRow(page, 'note2');
    const grandchild = noteRow(page, 'note3');
    await setCaretAtText(page, 'note1');
    await page.keyboard.press('Control+Enter');
    await expect(parent).toHaveAttribute('data-folded', 'true');
    await expect(grandchild).toHaveAttribute('data-note-checked', 'true');
    await expect(child).toBeHidden();

    await page.keyboard.press('Control+z');
    await expect(grandchild).toBeVisible();
    await expect(parent).not.toHaveAttribute('data-note-checked', 'true');
    await expect(grandchild).not.toHaveAttribute('data-note-checked', 'true');

    await page.keyboard.press('Control+Enter');
    await expect(child).toBeHidden();
    await page.keyboard.press('Control+Enter');
    await expect(parent).not.toHaveAttribute('data-note-checked', 'true');
    await expect(child).toBeHidden();

    await page.keyboard.press('Control+Enter');
    const menu = await openNoteMenu(page, 'note1', { anchor: 'caret', openMethod: 'shortcut' });
    await menu.pressShortcut('f');
    await expect(grandchild).toBeVisible();
    const textColor = await parent.evaluate((row) => getComputedStyle(row).color);
    await expect(grandchild).toHaveCSS('color', textColor);
  });

  test('a checked range stays selected and its highlight follows the fold', async ({ page, editor }) => {
    await editor.load('tree-complex');
    await setCaretAtText(page, 'note2', 0);
    for (let step = 0; step < 3; step++) await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Control+Enter');
    await expect(noteRow(page, 'note2')).toHaveAttribute('data-folded', 'true');

    const highlightGap = async () => {
      const height = await editorLocator(page).locator('.editor-root').evaluate((root) =>
        Number.parseFloat(root.style.getPropertyValue('--structural-selection-height')));
      const first = (await noteRow(page, 'note2').boundingBox())!;
      const last = (await noteRow(page, 'note4').boundingBox())!;
      return Math.abs(height - (last.y + last.height - first.y));
    };
    await expect.poll(highlightGap).toBeLessThan(1);

    await page.keyboard.press('Control+Enter');
    await expect(noteRow(page, 'note4')).not.toHaveAttribute('data-note-checked', 'true');
    await expect(noteRow(page, 'note2')).not.toHaveAttribute('data-note-checked', 'true');
  });

  test('toggles folding via double-shift then F and hides descendants', async ({ page, editor }) => {
    await editor.load('tree');

    const listItem = editorLocator(page).locator('li.list-item:not(.list-nested-item)').filter({ hasText: 'note2' }).first();
    const childItem = editorLocator(page).locator('li.list-item:not(.list-nested-item)').filter({ hasText: 'note3' }).first();
    await expect(listItem).toBeVisible();
    await expect(childItem).toBeVisible();
    await expect(editor).toMatchOutline(`
      - note1
      - note2
          - note3
    `);

    await setCaretAtText(page, 'note2', 0);
    const foldMenu = await openNoteMenu(page, 'note2', { anchor: 'caret', openMethod: 'shortcut' });
    await foldMenu.pressShortcut('f');
    await foldMenu.expectClosed();

    await expect(listItem).toHaveAttribute('data-folded', 'true');
    await expect(childItem).toBeHidden();
    await expect(editor).toMatchOutline(`
      - note1
      - note2
          - folded:: true
          - note3
    `);

    const unfoldMenu = await openNoteMenu(page, 'note2', { anchor: 'caret', openMethod: 'shortcut' });
    await unfoldMenu.pressShortcut('f');
    await unfoldMenu.expectClosed();
    await expect(listItem).not.toHaveAttribute('data-folded', 'true');
    await expect(childItem).toBeVisible();
    await expect(editor).toMatchOutline(`
      - note1
      - note2
          - note3
    `);
  });

  test('folding a note that has a body hides its children and keeps the body', async ({ page, editor }) => {
    // tree: note1; note2 > note3. Give note2 a body, which sits among its
    // children, then fold and verify the child hides.
    await editor.load('tree');

    await setCaretAtText(page, 'note2', Number.POSITIVE_INFINITY);
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('its body');

    const listItem = editorLocator(page).locator('li.list-item:not(.list-nested-item)').filter({ hasText: 'note2' }).first();
    const childItem = editorLocator(page).locator('li.list-item:not(.list-nested-item)').filter({ hasText: 'note3' }).first();
    await expect(childItem).toBeVisible();

    await setCaretAtText(page, 'note2', 0);
    const foldMenu = await openNoteMenu(page, 'note2', { anchor: 'caret', openMethod: 'shortcut' });
    await foldMenu.pressShortcut('f');
    await foldMenu.expectClosed();

    await expect(listItem).toHaveAttribute('data-folded', 'true');
    await expect(childItem).toBeHidden();
    await expect(editorLocator(page).locator('.note-body', { hasText: 'its body' })).toBeVisible();
  });

  test('opening note menu via shortcut does not toggle folding', async ({ page, editor }) => {
    await editor.load('tree');

    const listItem = editorLocator(page).locator('li.list-item:not(.list-nested-item)').filter({ hasText: 'note2' }).first();
    const childItem = editorLocator(page).locator('li.list-item:not(.list-nested-item)').filter({ hasText: 'note3' }).first();
    await expect(listItem).toBeVisible();
    await expect(childItem).toBeVisible();

    await openNoteMenu(page, 'note2', { anchor: 'caret', openMethod: 'shortcut' });

    await expect(listItem).not.toHaveAttribute('data-folded', 'true');
    await expect(childItem).toBeVisible();
  });

  test('folding collapses descendant selection to the folded note', async ({ page, editor }) => {
    await editor.load('tree');

    await setCaretAtText(page, 'note3', 2);

    const listItem = editorLocator(page).locator('li.list-item:not(.list-nested-item)').filter({ hasText: 'note2' }).first();
    const listItemBox = (await listItem.boundingBox())!;
    await page.mouse.move(listItemBox.x + listItemBox.width / 2, listItemBox.y + listItemBox.height / 2);
    const foldButton = editorLocator(page).locator('.note-controls__button--expanded');
    await expect(foldButton).toBeVisible();
    await foldButton.click();

    await expect(listItem).toHaveAttribute('data-folded', 'true');

    const selection = await page.evaluate(() => {
      const sel = globalThis.getSelection();
      if (!sel || sel.rangeCount === 0) {
        return null;
      }
      const anchor = sel.anchorNode;
      const text = anchor?.textContent ?? null;
      return {
        isCollapsed: sel.isCollapsed,
        anchorText: text,
        anchorOffset: sel.anchorOffset,
      };
    });

    expect(selection).not.toBeNull();
    expect(selection?.isCollapsed).toBe(true);
    expect(selection?.anchorText).toContain('note2');
    expect(selection?.anchorOffset).toBe((selection?.anchorText ?? '').length);
  });

  test('folding collapses a caret inside a descendant body to the folded note', async ({ page, editor }) => {
    // tree: note1; note2 > note3. Give note3 a body and leave the caret in it,
    // then fold note2. The caret must collapse to note2, not stay stranded in
    // the now-hidden body.
    await editor.load('tree');

    await setCaretAtText(page, 'note3', Number.POSITIVE_INFINITY);
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('the body');

    const listItem = editorLocator(page).locator('li.list-item:not(.list-nested-item)').filter({ hasText: 'note2' }).first();
    const listItemBox = (await listItem.boundingBox())!;
    await page.mouse.move(listItemBox.x + listItemBox.width / 2, listItemBox.y + listItemBox.height / 2);
    const foldButton = editorLocator(page).locator('.note-controls__button--expanded');
    await expect(foldButton).toBeVisible();
    await foldButton.click();

    await expect(listItem).toHaveAttribute('data-folded', 'true');

    const selection = await page.evaluate(() => {
      const sel = globalThis.getSelection();
      if (!sel || sel.rangeCount === 0) {
        return null;
      }
      const anchor = sel.anchorNode;
      const el = anchor instanceof Element ? anchor : anchor?.parentElement ?? null;
      return {
        isCollapsed: sel.isCollapsed,
        anchorText: anchor?.textContent ?? null,
        inBody: Boolean(el?.closest('.note-body')),
      };
    });

    expect(selection).not.toBeNull();
    expect(selection?.isCollapsed).toBe(true);
    expect(selection?.inBody).toBe(false);
    expect(selection?.anchorText).toContain('note2');
  });
});
