import { expect, isolatedTest as test } from '#editor/fixtures';
import { editorLocator, homeZoomBreadcrumb, homeView, noteRow as row, setCaretAtText, zoomBreadcrumbs } from '#editor/locators';
import { createUserNotebook } from '../_support/documents';
import { openNoteMenu } from './_support/menu';
import { createEditorDocumentPath } from './_support/routes';

test.describe('Document layout', () => {
  test('sets outline rows 32px apart and indents nested notes by 32px', async ({ page, editor }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await editor.load('tree');
    const textBox = async (name: string) => (await editorLocator(page).locator('[data-lexical-text="true"]', { hasText: name }).first().boundingBox())!;
    const [note1, note2, note3] = [await textBox('note1'), await textBox('note2'), await textBox('note3')];

    expect(note2.y - note1.y).toBeCloseTo(32, 0);
    expect(note3.y - note2.y).toBeCloseTo(32, 0);
    expect(note3.x - note2.x).toBeCloseTo(32, 0);
  });

  test('starts the breadcrumb, the location heading, and note bullets on one edge', async ({ page, editor }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await editor.load('flat');

    const edges = await page.evaluate(() => {
      const left = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().left;
      const note = document.querySelector('.editor-root li.list-item')!;
      return {
        breadcrumb: left('[data-zoom-crumb="home"]'),
        heading: left('.location-header-title'),
        bullet: note.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(note, '::before').left),
      };
    });
    expect(edges.breadcrumb).toBeCloseTo(edges.bullet, 0);
    expect(edges.heading).toBeCloseTo(edges.bullet, 0);
  });

  test('keeps the following note in place when indenting a single-line note', async ({ page, editor }) => {
    await editor.load('flat');
    await setCaretAtText(page, 'note2');
    const note2 = row(page, 'note2');
    const note3 = row(page, 'note3');
    const initialLeft = (await note2.boundingBox())!.x;
    const initialTop = (await note3.boundingBox())!.y;

    await page.keyboard.press('Tab');

    await expect.poll(async () => (await note2.boundingBox())!.x).toBeGreaterThan(initialLeft);
    expect((await note3.boundingBox())!.y).toBe(initialTop);
  });

  test('sets the note menu in a 280px panel with 36px items', async ({ page, editor }) => {
    await editor.load('tree');
    const menu = await openNoteMenu(page, 'note2', { anchor: 'caret', openMethod: 'shortcut' });
    const panel = (await menu.menu.boundingBox())!;
    const item = (await menu.itemOrder.first().boundingBox())!;

    expect(panel.width).toBeGreaterThanOrEqual(280);
    expect(item.height).toBe(36);
  });

  test('sets the rename dialog with a 22px title, a 44px input and 48px buttons', async ({ page, editor }) => {
    await editor.load('basic');
    await homeZoomBreadcrumb(page).click();
    const row = homeView(page).getByRole('listitem').first();
    await row.hover();
    await row.getByRole('button', { name: /^Actions for/u }).click();
    await page.getByRole('menuitem', { name: /^Rename/u }).click();
    const dialog = page.getByRole('dialog');
    const input = (await dialog.getByLabel('Document name').boundingBox())!;
    const cancel = (await dialog.getByRole('button', { name: 'Cancel', exact: true }).boundingBox())!;
    const titleSize = await dialog.getByRole('heading').evaluate((element) => getComputedStyle(element).fontSize);

    expect(titleSize).toBe('22px');
    expect(input.height).toBe(44);
    expect(cancel.height).toBe(48);
  });

  test('keeps a long unbroken document name inside the header on narrow screens', async ({ page }) => {
    const notebook = await createUserNotebook(page, 'W'.repeat(60));
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(createEditorDocumentPath(notebook));
    await editorLocator(page).locator('.editor-input').first().waitFor();

    const crumb = zoomBreadcrumbs(page).locator('[data-zoom-crumb="document"]');
    const title = page.getByRole('heading', { level: 1 });
    await expect(crumb).toBeVisible();
    await expect(title).toBeVisible();
    const overflow = await page.evaluate(() => ({
      header: window.document.querySelector<HTMLElement>('.document-header')!.scrollWidth -
        window.document.querySelector<HTMLElement>('.document-header')!.clientWidth,
      page: window.document.documentElement.scrollWidth - window.document.documentElement.clientWidth,
    }));
    expect(overflow).toEqual({ header: 0, page: 0 });
    for (const element of [crumb, title]) {
      const box = (await element.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(375);
    }
  });

  test('stacks the breadcrumb and search controls without horizontal overflow on narrow screens', async ({ page, editor }) => {
    await editor.load('basic');
    await page.setViewportSize({ width: 375, height: 812 });
    await editorLocator(page).locator('.editor-input').first().waitFor();

    const shell = editorLocator(page)
      .locator('xpath=ancestor-or-self::*[contains(@class,"document-editor-shell")]');
    const breadcrumbs = shell.locator('.document-header-breadcrumbs');
    const actions = shell.locator('.document-header-actions');
    await expect(breadcrumbs).toBeVisible();
    await expect(actions).toBeVisible();

    const [breadcrumbsBox, actionsBox] = await Promise.all([
      breadcrumbs.boundingBox(),
      actions.boundingBox(),
    ]);
    expect(breadcrumbsBox).not.toBeNull();
    expect(actionsBox).not.toBeNull();
    expect(actionsBox!.y).toBeGreaterThanOrEqual(breadcrumbsBox!.y + breadcrumbsBox!.height);

    const overflow = await page.evaluate(() => ({
      header: document.querySelector<HTMLElement>('.document-header')!.scrollWidth -
        document.querySelector<HTMLElement>('.document-header')!.clientWidth,
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    expect(overflow).toEqual({ header: 0, page: 0 });
  });
});
