import { expect, isolatedTest as test } from '#editor/fixtures';
import { editorLocator, noteRow, setCaretAtText } from '#editor/locators';

test.describe('Document accessibility', () => {
  test('names the outline and its save status for assistive technology', async ({ page, editor }) => {
    await editor.load('basic');

    await expect(page.getByRole('textbox', { name: 'Outline' })).toBeVisible();
    await expect(page.getByRole('img', { name: /Saved to server/u })).toBeVisible();
  });

  test('shows keyboard navigation and whole-note selection in forced colors', async ({ page, editor }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await editor.load('flat');
    await setCaretAtText(page, 'note2');
    await page.keyboard.press('Shift');
    await page.keyboard.press('Shift');
    const menu = page.getByRole('menu');
    await page.keyboard.press('ArrowDown');
    const firstItem = await menu.screenshot();
    await page.keyboard.press('ArrowDown');
    expect((await menu.screenshot()).equals(firstItem)).toBe(false);

    await page.keyboard.press('Escape');
    await page.keyboard.press('ControlOrMeta+k');
    const results = page.getByRole('listbox');
    const firstResult = await results.screenshot();
    await page.keyboard.press('ArrowDown');
    expect((await results.screenshot()).equals(firstResult)).toBe(false);

    await page.keyboard.press('Escape');
    await setCaretAtText(page, 'note2');
    await page.keyboard.press('ControlOrMeta+a');
    const row = noteRow(page, 'note2');
    const selectedText = await row.screenshot();
    await page.keyboard.press('ControlOrMeta+a');
    expect((await row.screenshot()).equals(selectedText)).toBe(false);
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
