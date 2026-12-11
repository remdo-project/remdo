import { expect, test } from '#editor/fixtures';
import { editorLocator, markerCenter, noteRow } from '#editor/locators';
import { createUserNotebook } from '../_support/documents';
import { createEditorDocumentPath } from './_support/routes';

test.describe('Zoom bullet hover', () => {
  test('matches the rendered bullet width', async ({ page, editor }) => {
    await editor.load('flat');

    const listItem = editorLocator(page).locator('li.list-item').first();
    await expect(listItem).toBeVisible();

    const metrics = await listItem.evaluate((element) => {
      const beforeStyle = globalThis.getComputedStyle(element, '::before');
      const rect = element.getBoundingClientRect();
      const width = Number.parseFloat(beforeStyle.width);
      const height = Number.parseFloat(beforeStyle.height);
      if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
        return null;
      }
      const left = Number.parseFloat(beforeStyle.left);
      const top = Number.parseFloat(beforeStyle.top);
      const baseLeft = rect.left + (Number.isFinite(left) ? left : 0);
      const baseTop = rect.top + (Number.isFinite(top) ? top : 0);
      const textNode = element.querySelector('[data-lexical-text="true"]');
      const textRect = textNode ? textNode.getBoundingClientRect() : null;
      return {
        start: baseLeft,
        end: baseLeft + width,
        y: baseTop + height / 2,
        width,
        height,
        textCenterY: textRect ? textRect.top + textRect.height / 2 : null,
      };
    });

    expect(metrics).not.toBeNull();
    if (!metrics) {
      return;
    }

    expect(Math.abs(metrics.width - metrics.height)).toBeLessThanOrEqual(1);
    if (metrics.textCenterY !== null) {
      expect(Math.abs(metrics.textCenterY - metrics.y)).toBeLessThanOrEqual(4);
    }

    await page.mouse.move(metrics.end + 10, metrics.y);
    await expect(listItem).not.toHaveAttribute('data-zoom-bullet-hover', 'true');

    await page.mouse.move(metrics.start + 1, metrics.y);
    await expect(listItem).toHaveAttribute('data-zoom-bullet-hover', 'true');

    await page.mouse.move(metrics.end - 1, metrics.y);
    await expect(listItem).toHaveAttribute('data-zoom-bullet-hover', 'true');

    await page.mouse.move(metrics.end + 2, metrics.y);
    await expect(listItem).not.toHaveAttribute('data-zoom-bullet-hover', 'true');
  });

  test('reserves one column for sibling numbers and keeps a numbered checkbox independently clickable', async ({ page }) => {
    const notebook = await createUserNotebook(page, 'Numbered tasks', '99. Draft\n100. Publish\n101. [ ] Archive');
    await page.goto(createEditorDocumentPath(notebook));
    const draft = noteRow(page, 'Draft');
    const publish = noteRow(page, 'Publish');
    const archive = noteRow(page, 'Archive');
    await expect(archive).toHaveAttribute('data-number', '101');
    await page.evaluate(() => document.fonts.ready);

    const draftText = (await draft.getByText('Draft', { exact: true }).boundingBox())!;
    const publishText = (await publish.getByText('Publish', { exact: true }).boundingBox())!;
    expect(draftText.x).toBeCloseTo(publishText.x);

    const marker = await archive.evaluate(row => {
      const box = row.getBoundingClientRect();
      const number = getComputedStyle(row, '::before');
      const checkbox = getComputedStyle(row, '::after');
      const context = document.createElement('canvas').getContext('2d')!;
      context.font = number.font;
      const inkWidth = context.measureText('101.').width;
      return {
        width: Number.parseFloat(number.width), inkWidth, left: box.x + Number.parseFloat(number.left),
        checkboxLeft: box.x + Number.parseFloat(checkbox.left), checkboxWidth: Number.parseFloat(checkbox.width),
        y: box.y + box.height / 2,
      };
    });
    expect(marker.width).toBeGreaterThanOrEqual(marker.inkWidth);
    expect(marker.left + marker.width).toBeLessThan(marker.checkboxLeft);
    await page.mouse.move((marker.left + marker.width + marker.checkboxLeft) / 2, marker.y);
    await expect(archive).not.toHaveAttribute('data-zoom-bullet-hover', 'true');
    await page.mouse.click(marker.checkboxLeft + marker.checkboxWidth / 2, marker.y);
    await expect(archive).toHaveAttribute('aria-checked', 'true');
    await page.mouse.move(marker.left + marker.width - 1, marker.y);
    await expect(archive).toHaveAttribute('data-zoom-bullet-hover', 'true');
    // Chromium can retain the transitioning RGB channels even at zero alpha.
    await expect.poll(() => archive.evaluate(row => getComputedStyle(row, '::before').backgroundColor))
      .toMatch(/^rgba\(\d+, \d+, \d+, 0\)$/u);
    await page.mouse.click(marker.left + marker.width - 1, marker.y);
    await expect(archive).toHaveAttribute('data-zoom-root', 'true');
  });

  test('keeps the checkbox hover on the zoom root', async ({ page }) => {
    const notebook = await createUserNotebook(page, 'Zoomed task', '- [ ] Parent\n    - Child');
    await page.goto(createEditorDocumentPath(notebook));
    const parent = noteRow(page, 'Parent');
    const bullet = (await markerCenter(parent))!;
    await page.mouse.click(bullet.x, bullet.y);
    await expect(parent).toHaveAttribute('data-zoom-root', 'true');
    const checkbox = (await markerCenter(parent, '::after'))!;
    await page.mouse.move(checkbox.x, checkbox.y);
    await expect(parent).toHaveAttribute('data-zoom-checkbox-hover', 'true');
  });
});
