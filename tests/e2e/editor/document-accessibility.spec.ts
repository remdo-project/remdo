import { expect, isolatedTest as test } from '#editor/fixtures';
import type { Locator } from '#editor/fixtures';
import { editorLocator, noteRow, setCaretAtText } from '#editor/locators';
import { openNoteMenu } from './_support/menu';

test.describe('Document accessibility', () => {
  test('names the outline and its save status for assistive technology', async ({ page, editor }) => {
    await editor.load('basic');

    await expect(page.getByRole('textbox', { name: 'Outline' })).toBeVisible();
    const status = page.getByRole('button', { name: /Up to date/u });
    await status.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Notebook status' })).toContainText('The server has acknowledged your edits.');
    await page.keyboard.press('Escape');
    await expect(status).toBeFocused();
  });

  test('shows keyboard navigation and whole-note selection in forced colors', async ({ page, editor }) => {
    const expectKeyToChangeLook = async (target: Locator, key: string) => {
      const before = await target.screenshot();
      await page.keyboard.press(key);
      expect((await target.screenshot()).equals(before)).toBe(false);
    };
    await page.emulateMedia({ forcedColors: 'active' });
    await editor.load('flat');
    const { menu } = await openNoteMenu(page, 'note2', { openMethod: 'shortcut', anchor: 'caret' });
    await page.keyboard.press('ArrowDown');
    await expectKeyToChangeLook(menu, 'ArrowDown');

    await page.keyboard.press('Escape');
    await page.keyboard.press('ControlOrMeta+k');
    await expectKeyToChangeLook(page.getByRole('listbox'), 'ArrowDown');

    await page.keyboard.press('Escape');
    await setCaretAtText(page, 'note2');
    await page.keyboard.press('ControlOrMeta+a');
    await expectKeyToChangeLook(noteRow(page, 'note2'), 'ControlOrMeta+a');
  });

  test('keeps the bullet and checkbox visible against the forced-color surface', async ({ page, editor }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await editor.load('tree-list-types');
    const colors = await noteRow(page, 'note4').evaluate(row => ({
      bullet: getComputedStyle(row, '::before').backgroundColor,
      checkbox: getComputedStyle(row, '::after').backgroundColor,
      surface: getComputedStyle(document.body).backgroundColor,
    }));
    expect(colors.bullet).not.toBe(colors.surface);
    expect(colors.checkbox).not.toBe(colors.surface);
  });

  test('keeps the pointer-only note controls out of the tab order', async ({ page, editor }) => {
    await editor.load('basic');
    await editorLocator(page).locator('[data-lexical-text="true"]', { hasText: 'note1' }).first().hover();

    await expect(editorLocator(page).locator('.note-controls__button--menu')).toHaveAttribute('tabindex', '-1');
  });
});
