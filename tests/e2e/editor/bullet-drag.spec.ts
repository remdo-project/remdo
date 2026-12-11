import { expect, test } from '#editor/fixtures';
import type { Page } from '#editor/fixtures';
import { editorLocator, markerCenter, noteRow, setCaretAtText } from '#editor/locators';
import { createUserNotebook } from '../_support/documents';
import { createEditorDocumentPath } from './_support/routes';
import { ensureReady } from './_support/bridge';
import { openNoteMenu } from './_support/menu';

async function marker(page: Page, note: string) {
  const row = noteRow(page, note);
  await row.scrollIntoViewIfNeeded();
  return (await markerCenter(row))!;
}

async function grab(page: Page, label: string) {
  const point = await marker(page, label);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
}

test('one visible gap offers distinct depths and moves the subtree in one undo step', async ({ page, editor }) => {
  await editor.load('tree-complex');
  const root = await marker(page, 'note1');
  const child = await marker(page, 'note4');
  const line = editorLocator(page).locator('.note-drop-line');
  await grab(page, 'note6');
  await page.mouse.move(root.x, child.bottom - 1);
  await expect(line).toBeVisible();
  const outer = (await line.boundingBox())!;
  const preview = editorLocator(page).locator('.note-drag-preview');
  await expect(preview.getByText('note6 · 1 descendant', { exact: true })).toBeVisible();
  const sourceWidth = (await preview.boundingBox())!.width;
  await page.mouse.move(child.x, child.bottom - 1);
  const inner = (await line.boundingBox())!;
  expect(inner.y).toBeCloseTo(outer.y);
  expect(inner.x).toBeCloseTo(child.x, 0);
  expect(inner.x).toBeGreaterThan(outer.x);
  // A different destination changes the line and announcement without resizing the visible source label.
  expect((await preview.boundingBox())!.width).toBe(sourceWidth);
  await page.mouse.up();
  await expect(editor).toMatchOutline(`
    - note1
        - note2
            - note3
        - note4
        - note6
            - note7
    - note5
  `);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(editor).toMatchOutline(`
    - note1
        - note2
            - note3
        - note4
    - note5
    - note6
        - note7
  `);
});

test('hover reveals folded children locally and cancel restores the folded view', async ({ page, editor }) => {
  await editor.load('tree');
  const child = await marker(page, 'note3');
  await setCaretAtText(page, 'note2');
  const menu = await openNoteMenu(page, 'note2', { anchor: 'caret', openMethod: 'shortcut' });
  await menu.pressShortcut('f');
  await expect(noteRow(page, 'note3')).toBeHidden();
  const parent = await marker(page, 'note2');
  await grab(page, 'note1');
  await page.mouse.move(child.x, parent.bottom - 1);
  await expect(noteRow(page, 'note3')).toBeVisible();
  await expect(noteRow(page, 'note2')).toHaveAttribute('data-folded', 'true');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(noteRow(page, 'note3')).toBeHidden();
  await grab(page, 'note1');
  await page.mouse.move(child.x, parent.bottom - 1);
  await expect(noteRow(page, 'note3')).toBeVisible();
  await page.mouse.up();
  await expect(editor).toMatchOutline(`
    - note2
        - note1
        - note3
  `);
});

test('a folded branch counts hidden descendants and a range counts its selected siblings', async ({ page, editor }) => {
  await editor.load('tree-complex');
  await setCaretAtText(page, 'note1');
  const menu = await openNoteMenu(page, 'note1', { anchor: 'caret', openMethod: 'shortcut' });
  await menu.pressShortcut('f');
  await expect(noteRow(page, 'note3')).toBeHidden();
  const preview = editorLocator(page).locator('.note-drag-preview');
  const target = await marker(page, 'note6');
  await grab(page, 'note1');
  await page.mouse.move(target.x, target.y);
  await expect(preview.getByText('note1 · 3 descendants', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.up();

  const expand = await openNoteMenu(page, 'note1', { anchor: 'caret', openMethod: 'shortcut' });
  await expand.pressShortcut('f');
  await expect(noteRow(page, 'note3')).toBeVisible();
  await setCaretAtText(page, 'note1');
  await noteRow(page, 'note5').getByText('note5').click({ modifiers: ['Shift'] });
  await expect(editorLocator(page).locator('.editor-input')).toHaveClass(/editor-input--structural/);
  await grab(page, 'note3');
  const end = await marker(page, 'note6');
  await page.mouse.move(end.x, end.y);
  await expect(preview.getByText('2 selected notes', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.up();
});

test('grabbing a selected sibling moves the range and holds the controls on the grabbed row', async ({ page, editor }) => {
  await editor.load('flat');
  await setCaretAtText(page, 'note1');
  await noteRow(page, 'note2').getByText('note2').click({ modifiers: ['Shift'] });
  const input = editorLocator(page).locator('.editor-input');
  await expect(input).toHaveClass(/editor-input--structural/);
  const target = await marker(page, 'note3');
  await grab(page, 'note2');
  const controls = editorLocator(page).locator('.note-controls');
  const original = (await controls.boundingBox())!;
  await page.mouse.move(target.x, target.bottom - 1);
  await expect(editorLocator(page).locator('.note-drop-line')).toBeVisible();
  expect((await controls.boundingBox())!.y).toBeCloseTo(original.y);
  await page.mouse.up();
  await expect(editor).toMatchOutline('- note3\n- note1\n- note2');
  await expect(input).toHaveClass(/editor-input--structural/);
});

test('a numbered checkbox marker drags independently of the checkbox', async ({ page }) => {
  const notebook = await createUserNotebook(page, 'Checklist drag', '1. [ ] Draft\n2. [x] Publish');
  await page.goto(createEditorDocumentPath(notebook));
  await expect(noteRow(page, 'Draft')).toHaveAttribute('data-number', '1');
  await grab(page, 'Draft');
  const end = await marker(page, 'Publish');
  await page.mouse.move(end.x, end.bottom - 1);
  await page.mouse.up();
  await expect(noteRow(page, 'Draft')).toHaveAttribute('data-number', '2');
  await expect(noteRow(page, 'Draft')).toHaveAttribute('aria-checked', 'false');
});

test('a zoomed outline refuses a descendant gap and allows outdenting to its own root', async ({ page, editor }) => {
  await editor.load('tree-complex');
  const root = await marker(page, 'note1');
  await page.mouse.click(root.x, root.y);
  await expect(noteRow(page, 'note1')).toHaveAttribute('data-zoom-root', 'true');
  const line = editorLocator(page).locator('.note-drop-line');
  const inside = await marker(page, 'note3');
  await grab(page, 'note2');
  await page.mouse.move(inside.x, inside.bottom - 1);
  await expect(line).toBeHidden();
  await page.mouse.up();
  const beside = await marker(page, 'note4');
  await grab(page, 'note3');
  await page.mouse.move(beside.x, beside.bottom - 1);
  await expect(line).toBeVisible();
  await page.mouse.up();
  await expect(editor).toMatchOutline(`
    - note1
        - note2
        - note4
        - note3
    - note5
    - note6
        - note7
  `);
});

test('removing the previewed destination in another editor cancels the drop', async ({ page, editor, newEditorContext }) => {
  await editor.load('flat');
  const context = await newEditorContext();
  try {
    const peer = await context.newPage();
    await peer.goto(page.url());
    await ensureReady(peer);
    const target = await marker(page, 'note3');
    await grab(page, 'note1');
    await page.mouse.move(target.x, target.bottom - 1);
    const line = editorLocator(page).locator('.note-drop-line');
    await expect(line).toBeVisible();
    await setCaretAtText(peer, 'note3');
    await peer.keyboard.press('ControlOrMeta+a');
    await peer.keyboard.press('ControlOrMeta+a');
    await peer.keyboard.press('Backspace');
    await expect(noteRow(page, 'note3')).toHaveCount(0);
    await expect(line).toBeHidden();
    await page.mouse.up();
    await expect(editor).toMatchOutline('- note1\n- note2');
  } finally {
    await context.close();
  }
});

test.describe('touch bullet', () => {
  test.use({ hasTouch: true });
  test('a drag moves the note without moving the caret and a tap zooms', async ({ page, editor }) => {
    await editor.load('flat');
    await setCaretAtText(page, 'note2');
    const start = await marker(page, 'note1');
    const end = await marker(page, 'note3');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: start.x, y: start.y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: end.x, y: end.bottom - 1 }] });
    const preview = editorLocator(page).locator('.note-drag-preview');
    await expect(preview.getByText('note1', { exact: true })).toBeVisible();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(editor).toMatchOutline('- note2\n- note3\n- note1');
    expect(await page.evaluate(() => getSelection()?.anchorNode?.textContent)).toBe('note2');
    const tap = await marker(page, 'note1');
    await page.touchscreen.tap(tap.x, tap.y);
    await expect(noteRow(page, 'note1')).toHaveAttribute('data-zoom-root', 'true');
  });
});

test('a press whose release was lost ends at the next buttonless move', async ({ page, editor }) => {
  await editor.load('flat');
  const target = await marker(page, 'note3');
  await grab(page, 'note1');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: target.x, y: target.bottom - 1, button: 'none', buttons: 0 });
  await page.mouse.move(target.x, target.bottom - 1);
  await expect(editorLocator(page).locator('.note-drag-preview')).toHaveCount(0);
  await page.mouse.up();
  await expect(editor).toMatchOutline('- note1\n- note2\n- note3');
});

test('Escape during a stationary press reaches the selection and ends the press', async ({ page, editor }) => {
  await editor.load('flat');
  await setCaretAtText(page, 'note1');
  await noteRow(page, 'note2').getByText('note2').click({ modifiers: ['Shift'] });
  const input = editorLocator(page).locator('.editor-input');
  await expect(input).toHaveClass(/editor-input--structural/);
  await grab(page, 'note2');
  await page.keyboard.press('Escape');
  await expect(input).not.toHaveClass(/editor-input--structural/);
  await page.mouse.up();
  await expect(noteRow(page, 'note2')).not.toHaveAttribute('data-zoom-root', 'true');
});

test('holding beyond the top edge keeps scrolling the outline', async ({ page }) => {
  const content = Array.from({ length: 80 }, (_, i) => `- item ${String(i + 1).padStart(2, '0')}`).join('\n');
  const notebook = await createUserNotebook(page, 'Long outline', content);
  await page.goto(createEditorDocumentPath(notebook));
  await noteRow(page, 'item 80').scrollIntoViewIfNeeded();
  const scrolled = () => page.evaluate(() => [document.scrollingElement!, ...document.querySelectorAll('*')].reduce((sum, el) => sum + el.scrollTop, 0));
  const start = await scrolled();
  expect(start).toBeGreaterThan(0);
  const point = await marker(page, 'item 79');
  await grab(page, 'item 79');
  await page.mouse.move(point.x, point.y - 40, { steps: 4 });
  await page.mouse.move(point.x, -20, { steps: 4 });
  await expect.poll(scrolled).toBeLessThan(start - 100);
  await page.keyboard.press('Escape');
  await page.mouse.up();
});

