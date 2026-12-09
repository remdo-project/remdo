import { expect, test } from '#editor/fixtures';
import { editorLocator, noteRow, setCaretAtText } from '#editor/locators';
import { expectMenuNearRow } from './_support/menu';

test.describe('Mobile action toolbar', () => {
  test.use({
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  });

  test.beforeEach(async ({ context }) => {
    await context.addInitScript(() => {
      const viewport = Object.assign(new EventTarget(), {
        height: 844,
        offsetLeft: 0,
        offsetTop: 0,
        pageLeft: 0,
        pageTop: 0,
        scale: 1,
        width: 390,
      });
      Object.defineProperty(globalThis, 'visualViewport', {
        configurable: true,
        value: viewport,
      });
    });
  });

  test('stays on the visual viewport edge when the keyboard changes window geometry', async ({
    page,
    editor,
  }) => {
    await editor.load('flat');

    const toolbar = page.getByRole('toolbar', { name: 'Note actions' });
    await expect(toolbar).toBeVisible();
    await expect.poll(() => toolbar.evaluate((element) => element.getBoundingClientRect().bottom))
      .toBe(844);

    await page.evaluate(() => {
      // iOS may report innerHeight as the already-shrunken window while fixed
      // positioning remains tied to the taller layout viewport. The toolbar
      // must follow the visual viewport's lower edge directly: 120 + 480 = 600.
      Object.defineProperty(globalThis, 'innerHeight', {
        configurable: true,
        value: 600,
      });
      Object.assign(globalThis.visualViewport!, {
        height: 480,
        offsetTop: 120,
      });
      globalThis.visualViewport!.dispatchEvent(new Event('resize'));
    });

    await expect.poll(() => toolbar.evaluate((element) => element.getBoundingClientRect().bottom))
      .toBe(600);
  });

  test('is absent while the document can\'t be changed', async ({ page, editor }) => {
    await editor.load('flat');
    const toolbar = page.getByRole('toolbar', { name: 'Note actions' });
    await expect(toolbar).toBeVisible();

    await page.evaluate(() => globalThis.__remdoTestBridges!.list()[0]!.editor.setEditable(false));
    await expect(toolbar).toHaveCount(0);

    await page.evaluate(() => globalThis.__remdoTestBridges!.list()[0]!.editor.setEditable(true));
    await expect(toolbar).toBeVisible();
  });

  test('opens the note menu inside the viewport beside a deeply nested note', async ({ page, editor }) => {
    await editor.load('flat');
    await setCaretAtText(page, 'note1', Number.POSITIVE_INFINITY);
    for (const label of ['depth2', 'depth3', 'depth4']) {
      await page.keyboard.press('Enter');
      await page.keyboard.press('Tab');
      await page.keyboard.type(label);
    }

    await page.getByRole('toolbar', { name: 'Note actions' }).getByRole('button', { name: 'Note menu' }).tap();

    const menu = editorLocator(page).locator('[data-note-menu]');
    await expect(menu).toHaveCount(1);
    await expectMenuNearRow(menu, noteRow(page, 'depth4'), 390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });

  test('updates fold availability with the focus note and folds its children', async ({
    page,
    editor,
  }) => {
    await editor.load('tree');

    const toolbar = page.getByRole('toolbar', { name: 'Note actions' });
    const toggleFold = toolbar.getByRole('button', { name: 'Toggle fold' });
    const parent = noteRow(page, 'note2');
    const child = noteRow(page, 'note3');

    await setCaretAtText(page, 'note1');
    await expect(toggleFold).toHaveAttribute('aria-disabled', 'true');

    await setCaretAtText(page, 'note2');
    await expect(toggleFold).not.toHaveAttribute('aria-disabled', 'true');

    await toggleFold.click();
    await expect(parent).toHaveAttribute('data-folded', 'true');
    await expect(child).toBeHidden();
  });
});
