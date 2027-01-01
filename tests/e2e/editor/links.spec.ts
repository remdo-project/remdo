import { expect, test } from '#editor/fixtures';
import { attachPageGuards } from '#e2e/fixtures';
import { ensureReady, waitForSynced } from '#editor/bridge';
import { editorLocator, noteRow, setCaretAtText, zoomRoot } from '#editor/locators';
import { createUserNotebook } from '../_support/documents';
import { createEditorDocumentPath } from './_support/routes';

test.describe('note links', () => {
  test('inserts a note link from @ picker with Enter', async ({ page, editor }) => {
    await editor.load('flat');
    await setCaretAtText(page, 'note1', Number.POSITIVE_INFINITY);

    await page.keyboard.type(' @note2');

    const picker = editorLocator(page).locator('[data-note-link-picker]');
    await expect(picker).toHaveCount(1);
    await expect(picker.locator('[data-note-link-picker-item]')).toHaveCount(1);
    await expect(picker.locator('[data-note-link-picker-item]')).toContainText('note2');

    await page.keyboard.press('Enter');

    await expect(picker).toHaveCount(0);
    await expect(editorLocator(page).getByRole('link', { name: 'note2' })).toHaveCount(1);
    await expect(editorLocator(page).getByRole('button', { name: 'Backlinks for note2 (1)' })).toBeVisible();
    await expect(editor).toMatchOutline(`
      - note1 note2&#32;
          - id:: note1
      - note2
      - note3
    `);
  });

  test('swallows Ctrl/Cmd+Enter while the @ picker is open (no toggle-checked underneath)', async ({ page, editor }) => {
    // The picker owns the keyboard: an app shortcut chord (Cmd/Ctrl+Enter, which
    // toggles the note checked) must not run on the document underneath. Needs a
    // real browser — the fix is about KEY_DOWN command ordering vs. the app keymap.
    await editor.load('flat');
    await setCaretAtText(page, 'note1', Number.POSITIVE_INFINITY);
    await page.keyboard.type(' @note');

    const picker = editorLocator(page).locator('[data-note-link-picker]');
    await expect(picker).toHaveCount(1);

    const note1 = editorLocator(page).locator('li.list-item', { hasText: 'note1' }).first();
    await expect(note1).not.toHaveAttribute('data-note-checked', 'true');
    await page.keyboard.press('ControlOrMeta+Enter');

    // The chord did nothing: the note is still unchecked and the picker is open.
    // (The swallow is scoped to the app's structural chords — Cmd/Ctrl+Enter and
    // Cmd/Ctrl+Shift+Arrow — so ordinary editing chords like paste/copy/undo fall
    // through and can still edit the query. See useTriggerSession's CRITICAL
    // KEY_DOWN handler; paste-into-query is covered by inspection, not here, since
    // driving the OS clipboard in headless Chromium is unreliable.)
    await expect(note1).not.toHaveAttribute('data-note-checked', 'true');
    await expect(picker).toHaveCount(1);
  });

  test('exposes the combobox ARIA contract on the editor host while @ is open', async ({ page, editor }) => {
    // WAI-ARIA combobox: because the @ picker keeps DOM focus in the editor, the
    // combobox role lives on the editor host (not the popup), with aria-controls
    // →listbox and aria-activedescendant→highlighted option. It clears on close.
    await editor.load('flat');
    await setCaretAtText(page, 'note1', Number.POSITIVE_INFINITY);

    const host = editorLocator(page).locator('.editor-input').first();
    await expect(host).not.toHaveAttribute('role', 'combobox');

    await page.keyboard.type(' @note2');
    const picker = editorLocator(page).locator('[data-note-link-picker]');
    await expect(picker).toHaveCount(1);

    // Role/expanded on the host; aria-controls points at the listbox's id.
    await expect(host).toHaveAttribute('role', 'combobox');
    await expect(host).toHaveAttribute('aria-expanded', 'true');
    const listboxId = await picker.getAttribute('id');
    expect(listboxId).toBeTruthy();
    await expect(host).toHaveAttribute('aria-controls', listboxId!);

    // aria-activedescendant on the host matches the highlighted option's id.
    const activeOption = picker.locator('[data-note-link-picker-item-active="true"]');
    const activeId = await activeOption.getAttribute('id');
    expect(activeId).toBeTruthy();
    await expect(host).toHaveAttribute('aria-activedescendant', activeId!);

    // Escape closes the picker and clears the combobox state from the host.
    await page.keyboard.press('Escape');
    await expect(picker).toHaveCount(0);
    await expect(host).not.toHaveAttribute('role', 'combobox');
    await expect(host).not.toHaveAttribute('aria-controls', /.*/);
    await expect(host).not.toHaveAttribute('aria-activedescendant', /.*/);
  });

  test('clicking a note link zooms to its target in place, and Back returns', async ({ page, editor }) => {
    await editor.load('flat');
    await setCaretAtText(page, 'note1', Number.POSITIVE_INFINITY);

    await page.keyboard.type(' @note2');
    await page.keyboard.press('Enter');

    const link = editorLocator(page).getByRole('link', { name: 'note2' });
    await expect(link).toHaveCount(1);

    let loads = 0;
    page.on('load', () => { loads += 1; });

    await link.click();
    await expect(page).toHaveURL(new RegExp(String.raw`/n/${editor.docId}_note2$`));
    await expect(zoomRoot(page)).toHaveText('note2');

    await page.goBack();
    await expect(page).toHaveURL(createEditorDocumentPath(editor.docId));
    await expect(link).toBeVisible();
    expect(loads).toBe(0);
  });

  test('backlinks share the link accent and keep visible markers in forced colors', async ({ page, editor }) => {
    await editor.load('links');
    const pane = editorLocator(page);
    const row = pane.getByRole('button', { name: 'Backlinks for note2 (1)' });
    const accent = await pane.getByRole('link', { name: 'note2', exact: true }).evaluate(link => getComputedStyle(link).color);
    const marker = (el: Element) => getComputedStyle(el, '::before').backgroundColor;
    await expect(row).toHaveCSS('color', accent);
    expect(await row.evaluate(marker)).toBe(accent);
    await row.click();
    const entry = pane.locator('.backlink-entry');
    expect(await entry.evaluate(marker)).toBe(accent);

    await page.emulateMedia({ forcedColors: 'active' });
    await row.hover();
    const surface = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    for (const element of [row, entry, pane.locator('.note-controls__button--expanded')]) {
      expect(await element.evaluate(marker)).not.toBe(surface);
    }
  });

  test('the row controls fold backlinks without moving the caret or offering a note menu', async ({ page, editor }) => {
    await editor.load('links');
    const pane = editorLocator(page);
    const row = pane.getByRole('button', { name: 'Backlinks for note2 (1)' });
    await setCaretAtText(page, 'note7', Number.POSITIVE_INFINITY);
    await row.hover();
    const controls = pane.locator('.note-controls');
    const expand = controls.locator('.note-controls__button--folded');
    const menu = controls.locator('.note-controls__button--menu');
    await expect(expand).toBeVisible();
    await expect(menu).toHaveCount(0);
    const left = (element: Element) => element.getBoundingClientRect().left;
    const right = (element: Element) => element.getBoundingClientRect().right;
    const gap = await row.evaluate(left) - await expand.evaluate(right);
    await expand.click();
    await expect(row).toHaveAttribute('aria-expanded', 'true');
    await controls.locator('.note-controls__button--expanded').click();
    await expect(row).toHaveAttribute('aria-expanded', 'false');
    await expect(pane.locator('.editor-input')).toBeFocused();
    await page.keyboard.type('!');
    const leaf = noteRow(page, 'note7!');
    await expect(leaf).toBeVisible();
    await expect(menu).toBeVisible();
    await expect(expand).toHaveCount(0);
    // Whichever single control is available sits directly beside the bullet.
    expect(gap).toBeCloseTo(await leaf.evaluate(left) - await menu.evaluate(right));
  });

  test('a backlink labeled with the parent zooms to it and focuses the link-only child', async ({ page, editor }) => {
    await editor.load('links');
    const pane = editorLocator(page);
    const parent = noteRow(page, 'note6');
    await parent.hover();
    await pane.locator('.note-controls__button--expanded').click();
    await expect(noteRow(page, 'note7')).toBeHidden();

    await pane.getByRole('button', { name: 'Backlinks for note1 (3)' }).click();
    const passage = pane.getByRole('button', { name: 'note6', exact: true });
    await passage.click();
    await expect(zoomRoot(page)).toHaveText('note6');
    await expect(noteRow(page, 'note7')).toBeVisible();
    const link = pane.getByRole('link', { name: 'note1' });
    await expect.poll(() => link.evaluate(el => el.contains(getSelection()?.focusNode ?? null))).toBe(true);
    await page.goBack();
    await expect(passage).toBeFocused();
    await expect(noteRow(page, 'note7')).toBeHidden();
  });

  test('opens a compact backlink in its source body and returns to the source title with Back', async ({ page, editor }) => {
    await editor.load('links');
    const toggle = editorLocator(page).getByRole('button', { name: 'Backlinks for note1 (3)' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.focus();
    await page.keyboard.press('Enter');
    const passage = editorLocator(page).getByRole('button', { name: 'note3', exact: true });
    await expect(passage).toBeVisible();
    const bottom = (element: Element) => element.getBoundingClientRect().bottom;
    const top = (element: Element) => element.getBoundingClientRect().top;
    const outline = editorLocator(page).locator('.editor-input');
    expect(await toggle.evaluate(top)).toBeGreaterThanOrEqual(await outline.getByText('Owner body').evaluate(bottom));
    const lastEntry = editorLocator(page).getByRole('button', { name: 'note6', exact: true });
    await expect.poll(() => noteRow(page, 'note2').evaluate(top)).toBeGreaterThanOrEqual(await lastEntry.evaluate(bottom));

    await passage.click();
    await expect(page).toHaveURL(new RegExp(String.raw`/n/${editor.docId}_note3$`));
    await expect.poll(() => page.evaluate(() => getSelection()?.focusNode?.parentElement?.closest('.note-body')?.textContent))
      .toContain('note1');
    await page.goBack();
    await expect(passage).toBeFocused();
  });

  test('middle-clicking a note link opens it in a new tab', async ({ page, editor }) => {
    await editor.load('flat');
    await setCaretAtText(page, 'note1', Number.POSITIVE_INFINITY);
    await page.keyboard.type(' @note2');
    await page.keyboard.press('Enter');
    const link = editorLocator(page).getByRole('link', { name: 'note2' });
    await expect(link).toHaveCount(1);
    const editorUrl = page.url();

    const openedGuards: { detach?: () => void } = {};
    const openedPromise = page.context().waitForEvent('page', (openedPage) => {
      openedGuards.detach = attachPageGuards(openedPage);
      return true;
    });
    await link.click({ button: 'middle' });
    const opened = await openedPromise;
    try {
      await expect(opened).toHaveURL(new RegExp(String.raw`/n/${editor.docId}_note2$`));
      expect(page.url()).toBe(editorUrl);
      expect(page.context().pages()).toHaveLength(2);
    } finally {
      openedGuards.detach?.();
      await opened.close();
    }
  });

  test('clicking an external link opens a private tab', async ({ page, editor }) => {
    await editor.load('flat');
    await setCaretAtText(page, 'note1', Number.POSITIVE_INFINITY);
    const url = new URL('/logo.svg', page.url()).toString();
    await page.keyboard.type(` ${url}`);

    const link = editorLocator(page).getByRole('link', { name: url });
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');

    const openedGuards: { detach?: () => void } = {};
    const openedPromise = page.context().waitForEvent('page', (openedPage) => {
      openedGuards.detach = attachPageGuards(openedPage);
      return true;
    });
    await link.click();
    const opened = await openedPromise;
    try {
      await opened.waitForLoadState('domcontentloaded');
      expect(await opened.evaluate(() => globalThis.opener === null)).toBe(true);
      expect(await opened.evaluate(() => document.referrer)).toBe('');
    } finally {
      openedGuards.detach?.();
      await opened.close();
    }
  });

  test('middle-clicking an external link opens it once without an opener', async ({ page, editor }) => {
    await editor.load('flat');
    await setCaretAtText(page, 'note1', Number.POSITIVE_INFINITY);
    const url = new URL('/logo.svg', page.url()).toString();
    await page.keyboard.type(` ${url}`);
    const link = editorLocator(page).getByRole('link', { name: url });
    await expect(link).toHaveAttribute('target', '_blank');

    await page.evaluate(() => {
      const calls: string[][] = [];
      (globalThis as unknown as { openCalls: string[][] }).openCalls = calls;
      globalThis.open = (...args: unknown[]) => {
        calls.push(args.map(String));
        return null;
      };
    });
    await link.click({ button: 'middle' });

    await expect.poll(() => page.evaluate(() => (globalThis as unknown as { openCalls: string[][] }).openCalls))
      .toEqual([[url, '_blank', 'noopener,noreferrer']]);
  });

  test('inserts a note link from picker using pointer click', async ({ page, editor }) => {
    await editor.load('flat');
    await setCaretAtText(page, 'note1', Number.POSITIVE_INFINITY);

    await page.keyboard.type(' @note');

    const picker = editorLocator(page).locator('[data-note-link-picker]');
    const note3Option = picker.locator('[data-note-link-picker-item]').filter({ hasText: 'note3' }).first();
    await expect(note3Option).toHaveCount(1);

    await note3Option.hover();
    await expect(note3Option).toHaveAttribute('data-note-link-picker-item-active', 'true');

    await note3Option.click();

    await expect(picker).toHaveCount(0);
    await expect(editorLocator(page).getByRole('link', { name: 'note3' })).toHaveCount(1);
    await expect(editor).toMatchOutline(`
      - note1 note3&#32;
          - id:: note1
      - note2
      - note3
    `);
  });

  test('updates listbox active descendant for keyboard and hover', async ({ page, editor }) => {
    await editor.load('flat');
    await setCaretAtText(page, 'note1', Number.POSITIVE_INFINITY);

    await page.keyboard.type(' @note');

    // aria-activedescendant lives on the editor host (the combobox), not the
    // listbox: the @ picker keeps DOM focus in the editor (see popups.md).
    const host = editorLocator(page).locator('.editor-input').first();
    const listbox = editorLocator(page).locator('.note-link-picker[role="listbox"]');
    const options = listbox.locator('[data-note-link-picker-item]');
    const note2Option = options.filter({ hasText: 'note2' }).first();
    const note3Option = options.filter({ hasText: 'note3' }).first();

    await expect(options).toHaveCount(2);

    const note2Id = await note2Option.getAttribute('id');
    const note3Id = await note3Option.getAttribute('id');
    expect(note2Id).toBeTruthy();
    expect(note3Id).toBeTruthy();

    await expect(host).toHaveAttribute('aria-activedescendant', note2Id!);
    await expect(note2Option).toHaveAttribute('aria-selected', 'true');
    await expect(note3Option).toHaveAttribute('aria-selected', 'false');

    await page.keyboard.press('ArrowDown');

    await expect(host).toHaveAttribute('aria-activedescendant', note3Id!);
    await expect(note2Option).toHaveAttribute('aria-selected', 'false');
    await expect(note3Option).toHaveAttribute('aria-selected', 'true');

    await note2Option.hover();

    await expect(host).toHaveAttribute('aria-activedescendant', note2Id!);
    await expect(note2Option).toHaveAttribute('aria-selected', 'true');
    await expect(note3Option).toHaveAttribute('aria-selected', 'false');
  });

  test('arrow keys navigate the picker even when the editing note has a body', async ({ page, editor }) => {
    // A note with an adjacent body would otherwise have its plain Up/Down arrows
    // intercepted by body navigation; an open picker must take them first.
    await editor.load('flat');
    await setCaretAtText(page, 'note1', Number.POSITIVE_INFINITY);
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('the body');

    // Back to note1's content, then open the @ picker.
    await setCaretAtText(page, 'note1', Number.POSITIVE_INFINITY);
    await page.keyboard.type(' @note');

    const host = editorLocator(page).locator('.editor-input').first();
    const listbox = editorLocator(page).locator('.note-link-picker[role="listbox"]');
    const options = listbox.locator('[data-note-link-picker-item]');
    const note2Option = options.filter({ hasText: 'note2' }).first();
    const note3Option = options.filter({ hasText: 'note3' }).first();
    await expect(options).toHaveCount(2);

    const note3Id = await note3Option.getAttribute('id');

    // ArrowDown moves the active option to note3 (it does not redirect the caret
    // past the body). aria-activedescendant is on the editor host (the combobox).
    await page.keyboard.press('ArrowDown');
    await expect(host).toHaveAttribute('aria-activedescendant', note3Id!);
    await expect(note3Option).toHaveAttribute('aria-selected', 'true');
    await expect(note2Option).toHaveAttribute('aria-selected', 'false');

    // The picker ignores Left/Right, so ArrowRight must still run body navigation
    // (skip past the body) rather than entering it from outside the note.
    await page.keyboard.press('ArrowRight');
    const focusInBody = await page.evaluate(() => {
      const node = globalThis.getSelection()?.focusNode ?? null;
      const el = node instanceof Element ? node : node?.parentElement ?? null;
      return Boolean(el?.closest('.note-body'));
    });
    expect(focusInBody).toBe(false);
  });

  test('pressing Enter on no-results closes picker and keeps typed query text', async ({ page, editor }) => {
    await editor.load('flat');
    await setCaretAtText(page, 'note1', Number.POSITIVE_INFINITY);

    await page.keyboard.type(' @missing');

    const picker = editorLocator(page).locator('[data-note-link-picker]');
    await expect(picker).toHaveCount(1);
    await expect(picker.locator('[data-note-link-picker-empty="true"]')).toHaveCount(1);

    await page.keyboard.press('Enter');

    await expect(picker).toHaveCount(0);
    await expect(editor).toMatchOutline(`
      - note1 @missing
          - id:: note1
      - note2
      - note3
    `);
  });

  test('outside click closes link-query mode', async ({ page, editor }) => {
    await editor.load('flat');
    await setCaretAtText(page, 'note1', Number.POSITIVE_INFINITY);

    await page.keyboard.type(' @note');

    const picker = editorLocator(page).locator('[data-note-link-picker]');
    await expect(picker).toHaveCount(1);

    await page.evaluate(() => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    });

    await expect(picker).toHaveCount(0);
    await expect(editor).toMatchOutline(`
      - note1 @note
          - id:: note1
      - note2
      - note3
    `);
  });

  test('editor blur closes link-query mode', async ({ page, editor }) => {
    await editor.load('flat');
    await setCaretAtText(page, 'note1', Number.POSITIVE_INFINITY);

    await page.keyboard.type(' @note');

    const picker = editorLocator(page).locator('[data-note-link-picker]');
    await expect(picker).toHaveCount(1);

    await editorLocator(page).locator('.editor-input').first().evaluate((element) => {
      if (element instanceof HTMLElement) {
        element.blur();
      }
    });

    await expect(picker).toHaveCount(0);
    await expect(editor).toMatchOutline(`
      - note1 @note
          - id:: note1
      - note2
      - note3
    `);
  });

  test('searches the whole document while zoomed into a subtree', async ({ page, editor }) => {
    await editor.load('tree');

    await page.goto(createEditorDocumentPath(editor.docId, 'note2'));
    await editorLocator(page).locator('.editor-input').first().waitFor();

    await setCaretAtText(page, 'note3', Number.POSITIVE_INFINITY);
    await page.keyboard.type(' @note1');

    const picker = editorLocator(page).locator('[data-note-link-picker]');
    await expect(picker).toHaveCount(1);
    await expect(picker.locator('[data-note-link-picker-item]')).toHaveCount(1);
    await expect(picker.locator('[data-note-link-picker-item]')).toContainText('note1');

    await page.keyboard.press('Enter');

    await expect(editorLocator(page).getByRole('link', { name: 'note1' })).toHaveCount(1);
  });

  test('cross-document paste keeps link target doc from clipboard payload across isolated browser contexts', async ({ page, editor, newEditorContext }) => {
    await editor.load('flat');
    await page.evaluate(async ({ docId, module }) => {
      const { $linkNotes } = await import(module) as typeof import('#tests-common/linked-notes');
      await globalThis.__remdoTestBridges!.list()[0]!.mutate(() => $linkNotes(docId));
    }, { docId: editor.docId, module: '/tests/_support/linked-notes.ts' });
    await setCaretAtText(page, 'same ', 0);
    await page.keyboard.press('Shift+ArrowDown');

    const copyCombo = process.platform === 'darwin' ? 'Meta+C' : 'Control+C';
    await page.keyboard.press(copyCombo);

    const destinationContext = await newEditorContext();
    const destinationPage = await destinationContext.newPage();
    try {
      const destinationDocId = await createUserNotebook(destinationPage, `Destination ${Date.now()}`);
      await destinationPage.goto(createEditorDocumentPath(destinationDocId));
      await editorLocator(destinationPage).locator('.editor-input').first().waitFor();
      await ensureReady(destinationPage);
      // Per docs/specs/outliner/note-model.md, a fresh document starts with one empty note.
      // Click the editor input to place the caret in that note without loading a fixture.
      await editorLocator(destinationPage).locator('.editor-input').first().click();
      const pasteCombo = process.platform === 'darwin' ? 'Meta+V' : 'Control+V';
      await destinationPage.keyboard.press(pasteCombo);
      await waitForSynced(destinationPage);

      const pastedLink = editorLocator(destinationPage).getByRole('link', { name: 'note2' }).last();
      await expect(pastedLink).toHaveAttribute('href', new RegExp(`/n/${editor.docId}_note2$`));
    } finally {
      await destinationContext.close();
    }
  });
});

test.describe('note link picker on a phone-width viewport', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test('fits inside the viewport without widening the page', async ({ page, editor }) => {
    await editor.load('flat');
    // A long label takes the picker to its full width.
    await setCaretAtText(page, 'note3', Number.POSITIVE_INFINITY);
    await page.keyboard.type(' with a label long enough to give the picker its full width');
    await setCaretAtText(page, 'note1', Number.POSITIVE_INFINITY);
    await page.keyboard.type(' @');

    const picker = editorLocator(page).locator('[data-note-link-picker]');
    await expect(picker).toHaveCount(1);
    const box = (await picker.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });
});
