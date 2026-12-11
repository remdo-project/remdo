import type { SerializedLexicalNode } from 'lexical';
import type { Locator } from '#editor/fixtures';
import { expect, test } from '#editor/fixtures';
import { editorLocator, markerCenter, noteRow, setCaretAtText } from '#editor/locators';
import { createEditorDocumentPathRegExp } from './_support/routes';

const clickMarker = async (listItem: Locator, pseudo: '::before' | '::after') => {
  const metrics = await markerCenter(listItem, pseudo);
  expect(metrics).not.toBeNull();
  if (!metrics) {
    return;
  }
  await listItem.page().mouse.click(metrics.x, metrics.y);
};

test.describe('Checklist markers', () => {
  test('checkbox toggles when clicking the checkbox marker', async ({ page, editor }) => {
    await editor.load('tree-list-types');

    const childItem = editorLocator(page)
      .locator('li.list-item:not(.list-nested-item)')
      .filter({ hasText: 'note4' })
      .first();
    await expect(childItem).toHaveCount(1);
    await expect(childItem).toHaveAttribute('role', 'checkbox');
    await expect(childItem).toHaveAttribute('aria-checked', 'false');

    await clickMarker(childItem, '::after');
    await expect(childItem).toHaveAttribute('aria-checked', 'true');
    await expect(childItem).toHaveAttribute('data-note-checked', 'true');
  });

  test('bullet click zooms without toggling the checkbox', async ({ page, editor }) => {
    await editor.load('tree-list-types');

    const childItem = editorLocator(page)
      .locator('li.list-item:not(.list-nested-item)')
      .filter({ hasText: 'note4' })
      .first();
    await expect(childItem).toHaveCount(1);
    await expect(childItem).toHaveAttribute('role', 'checkbox');
    await expect(childItem).toHaveAttribute('aria-checked', 'false');

    await clickMarker(childItem, '::before');
    await expect(page).toHaveURL(createEditorDocumentPathRegExp(editor.docId, 'note4'));

    const zoomedItem = editorLocator(page)
      .locator('li.list-item:not(.list-nested-item)', { hasText: 'note4' })
      .first();
    await expect(zoomedItem).toHaveAttribute('aria-checked', 'false');
  });

  test('checkbox marker click inside a structural selection toggles the selected range', async ({
    page,
    editor,
  }) => {
    await editor.load('tree-list-types');

    const note3 = noteRow(page, 'note3');
    const note4 = noteRow(page, 'note4');

    await setCaretAtText(page, 'note3');
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Shift+ArrowDown');

    const input = editorLocator(page).locator('.editor-input');
    await expect(input).toHaveClass(/editor-input--structural/);

    await clickMarker(note4, '::after');

    // The range covers note3 and note4, so the click toggles both rather than
    // only the clicked note.
    await expect(note4).toHaveAttribute('aria-checked', 'true');
    await expect(note3).toHaveAttribute('data-note-checked', 'true');
  });

  test('checkbox marker click outside a structural selection toggles only that note', async ({
    page,
    editor,
  }) => {
    await editor.load('tree-list-types');

    const note1 = noteRow(page, 'note1');
    const note4 = noteRow(page, 'note4');

    await setCaretAtText(page, 'note1');
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Shift+ArrowDown');

    const input = editorLocator(page).locator('.editor-input');
    await expect(input).toHaveClass(/editor-input--structural/);

    await clickMarker(note4, '::after');

    await expect(note4).toHaveAttribute('aria-checked', 'true');
    await expect(note1).not.toHaveAttribute('data-note-checked', 'true');
  });

  test('checkbox click outside a check list leaves keyboard focus in the editor', async ({ page, editor }) => {
    await editor.load('tree-list-types');
    await page.evaluate(async () => {
      const api = globalThis.__remdoTestBridges!.list()[0]!;
      const state = api.getEditorState();
      const visit = (node: SerializedLexicalNode & { noteId?: string; checkbox?: boolean; children?: SerializedLexicalNode[] }) => {
        if (node.noteId === 'note6') {
          node.checkbox = true;
        }
        node.children?.forEach(visit);
      };
      visit(state.root);
      await api._bridge.applySerializedState(JSON.stringify(state));
    });

    const note6 = noteRow(page, 'note6');
    await expect(note6).toHaveAttribute('role', 'checkbox');
    const input = editorLocator(page).locator('.editor-input');
    await input.evaluate((element) => {
      document.getSelection()?.removeAllRanges();
      (element as HTMLElement).focus();
    });

    await clickMarker(note6, '::after');

    await expect(note6).toHaveAttribute('aria-checked', 'true');
    await expect(input).toBeFocused();
  });
});
