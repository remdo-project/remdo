import { expect, test } from '#editor/fixtures';
import { editorLocator, setCaretAtText } from '#editor/locators';
import { captureEditorSnapshot } from '#editor/state';
import { editorState, note, text } from '#tests-common/editor-states';

// Vertical arrow navigation is transparent to a note body (see
// docs/specs/outliner/body.md): it lands where it would if the body were not there,
// and never stops in a body. These run in a real browser because native caret
// movement (the thing under test) is not emulated by the unit-test environment.

async function addBody(page: Parameters<typeof setCaretAtText>[0], noteLabel: string, bodyText: string) {
  await setCaretAtText(page, noteLabel, Number.POSITIVE_INFINITY);
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type(bodyText);
}

/** True when the collapsed caret currently sits inside a note body. */
async function caretInBody(page: Parameters<typeof setCaretAtText>[0]): Promise<boolean> {
  return page.evaluate(() => {
    const node = globalThis.getSelection()?.anchorNode ?? null;
    const el = node instanceof Element ? node : node?.parentElement ?? null;
    return Boolean(el?.closest('.note-body'));
  });
}

test.describe('note body vertical navigation (docs/specs/outliner/body.md)', () => {
  test('ArrowDown from a note with a body skips it to the next note', async ({ page, editor }) => {
    await editor.load('flat');
    await addBody(page, 'note1', 'thebody');

    await setCaretAtText(page, 'note1', 0);
    await page.keyboard.press('ArrowDown');

    expect(await caretInBody(page)).toBe(false);
    expect((await captureEditorSnapshot(page)).selection?.anchorText).toBe('note2');
  });

  test('ArrowDown within a soft-wrapped note with a body moves to the next visual line', async ({ page, editor }) => {
    await editor.load('flat');
    // Replace note1's label with long text that wraps over several visual lines,
    // then give it a body. ArrowDown from the FIRST visual line must move to the
    // second visual line within note1 — not skip past the body to note2.
    await setCaretAtText(page, 'note1', Number.POSITIVE_INFINITY);
    await page.keyboard.press('Control+A');
    const longLabel = 'wordy '.repeat(60).trim();
    await page.keyboard.type(longLabel);
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('thebody');

    // Confirm note1's label actually wraps, else the test is vacuous.
    const wraps = await editorLocator(page)
      .locator('li.list-item', { hasText: 'wordy' })
      .first()
      .evaluate((el) => {
        const text = el.querySelector('[data-lexical-text="true"]') ?? el;
        const rect = text.getBoundingClientRect();
        const line = Number.parseFloat(getComputedStyle(el).lineHeight) || 16;
        return rect.height > line * 1.5;
      });
    expect(wraps).toBe(true);

    await setCaretAtText(page, longLabel, 0);
    await page.keyboard.press('ArrowDown');

    // Still in note1's label (moved down a wrapped line), not in the body, not note2.
    expect(await caretInBody(page)).toBe(false);
    expect((await captureEditorSnapshot(page)).selection?.anchorText).toBe(longLabel);
  });

  test('ArrowDown from a note with a body and children lands on the first child', async ({ page, editor }) => {
    // tree: note1; note2 > note3. Body on note2 (which has child note3).
    await editor.load('tree');
    await addBody(page, 'note2', 'thebody');

    await setCaretAtText(page, 'note2', 0);
    await page.keyboard.press('ArrowDown');

    expect(await caretInBody(page)).toBe(false);
    expect((await captureEditorSnapshot(page)).selection?.anchorText).toBe('note3');
  });

  test('ArrowUp into a nested body reaches the body owner, not the body', async ({ page, editor }) => {
    // tree-complex: note2 > note3 (leaf); note4 is note2's sibling. A body on
    // note3 renders just above note4, so ArrowUp from note4 must reach note3.
    await editor.load('tree-complex');
    await addBody(page, 'note3', 'thebody');

    await setCaretAtText(page, 'note4', 0);
    await page.keyboard.press('ArrowUp');

    expect(await caretInBody(page)).toBe(false);
    expect((await captureEditorSnapshot(page)).selection?.anchorText).toBe('note3');
  });

  test('arrows leave a body freely once the caret is inside it', async ({ page, editor }) => {
    await editor.load('flat');
    await addBody(page, 'note1', 'thebody');

    // Caret is inside the body after typing; ArrowDown leaves it to note2.
    await setCaretAtText(page, 'thebody', Number.POSITIVE_INFINITY);
    await page.keyboard.press('ArrowDown');

    expect(await caretInBody(page)).toBe(false);
    expect((await captureEditorSnapshot(page)).selection?.anchorText).toBe('note2');
  });

  test('ArrowRight at the end of a note with a body skips the body to the next note', async ({ page, editor }) => {
    await editor.load('flat');
    await addBody(page, 'note1', 'thebody');

    await setCaretAtText(page, 'note1', Number.POSITIVE_INFINITY);
    await page.keyboard.press('ArrowRight');

    expect(await caretInBody(page)).toBe(false);
    expect((await captureEditorSnapshot(page)).selection?.anchorText).toBe('note2');
  });

  test('ArrowLeft at the start of the note after a body skips the body to its owner', async ({ page, editor }) => {
    await editor.load('flat');
    await addBody(page, 'note1', 'thebody');

    // note2 sits after note1's body; ArrowLeft at note2's start reaches note1.
    await setCaretAtText(page, 'note2', 0);
    await page.keyboard.press('ArrowLeft');

    expect(await caretInBody(page)).toBe(false);
    expect((await captureEditorSnapshot(page)).selection?.anchorText).toBe('note1');
  });
});

/** True when the selection focus (the moving end) sits inside a note body. */
async function focusInBody(page: Parameters<typeof setCaretAtText>[0]): Promise<boolean> {
  return page.evaluate(() => {
    const node = globalThis.getSelection()?.focusNode ?? null;
    const el = node instanceof Element ? node : node?.parentElement ?? null;
    return Boolean(el?.closest('.note-body'));
  });
}

test.describe('note body shift-arrow selection boundary (docs/specs/outliner/body.md)', () => {
  test('Shift+ArrowLeft at the body start does not extend the selection out of the body', async ({ page, editor }) => {
    await editor.load('flat');
    await addBody(page, 'note1', 'thebody');

    await setCaretAtText(page, 'thebody', 0);
    await page.keyboard.press('Shift+ArrowLeft');

    expect(await focusInBody(page)).toBe(true);
  });

  test('Shift+ArrowRight at the body end does not extend the selection out of the body', async ({ page, editor }) => {
    await editor.load('flat');
    await addBody(page, 'note1', 'thebody');

    await setCaretAtText(page, 'thebody', Number.POSITIVE_INFINITY);
    await page.keyboard.press('Shift+ArrowRight');

    expect(await focusInBody(page)).toBe(true);
  });

  test('Shift+ArrowRight within the body still extends the selection', async ({ page, editor }) => {
    await editor.load('flat');
    await addBody(page, 'note1', 'thebody');

    await setCaretAtText(page, 'thebody', 0);
    await page.keyboard.press('Shift+ArrowRight');

    expect(await focusInBody(page)).toBe(true);
    const selectedLength = await page.evaluate(() => globalThis.getSelection()?.toString().length ?? 0);
    expect(selectedLength).toBe(1);
  });

  test('Shift+ArrowDown from mid-text in a single-line body does not extend out', async ({ page, editor }) => {
    await editor.load('flat');
    await addBody(page, 'note1', 'thebody');

    // Caret mid-text (not at the trailing edge); a single-line body has no line
    // below, so Shift+ArrowDown must not extend the focus into the next note.
    await setCaretAtText(page, 'thebody', 3);
    await page.keyboard.press('Shift+ArrowDown');

    expect(await focusInBody(page)).toBe(true);
  });

  test('Shift+ArrowUp from mid-text in a single-line body does not extend out', async ({ page, editor }) => {
    await editor.load('flat');
    await addBody(page, 'note2', 'thebody');

    await setCaretAtText(page, 'thebody', 3);
    await page.keyboard.press('Shift+ArrowUp');

    expect(await focusInBody(page)).toBe(true);
  });

  test('Shift+ArrowDown from the last line of a multi-line body does not extend out', async ({ page, editor }) => {
    await editor.load('flat');
    // Two-line body: 'one\ntwo'. The caret sits mid-text on the last line; with
    // no line below inside the body, Shift+ArrowDown must not escape to note2.
    await setCaretAtText(page, 'note1', Number.POSITIVE_INFINITY);
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('one');
    await page.keyboard.press('Enter');
    await page.keyboard.type('two');

    await setCaretAtText(page, 'two', 1);
    await page.keyboard.press('Shift+ArrowDown');

    expect(await focusInBody(page)).toBe(true);
  });

  test('Shift+ArrowDown from the first visual line of a soft-wrapped body extends within it', async ({ page, editor }) => {
    await editor.load('flat');
    // A long body with NO hard line breaks that wraps over several visual lines.
    // The body's line boundaries are visual, not LineBreakNodes, so the caret on
    // the first visual line is not the last line — Shift+ArrowDown must extend
    // the selection down a wrapped line (staying in the body), not be blocked.
    const longBody = 'wordy '.repeat(60).trim();
    await addBody(page, 'note1', longBody);

    // Confirm the body actually wraps (more than ~1.5 line tall), else the test
    // is vacuous in this layout.
    const wraps = await page.evaluate(() => {
      const el = document.querySelector('.note-body');
      if (!el) return false;
      const rect = el.getBoundingClientRect();
      const line = Number.parseFloat(getComputedStyle(el).lineHeight) || 16;
      return rect.height > line * 1.5;
    });
    expect(wraps).toBe(true);

    await setCaretAtText(page, longBody, 0);
    await page.keyboard.press('Shift+ArrowDown');

    // The selection extended (non-collapsed) and stayed inside the body.
    expect(await focusInBody(page)).toBe(true);
    const isCollapsed = await page.evaluate(() => globalThis.getSelection()?.isCollapsed ?? true);
    expect(isCollapsed).toBe(false);
  });

  test('Shift+ArrowUp shrinks an extended selection within a soft-wrapped body', async ({ page, editor }) => {
    await editor.load('flat');
    // Long wrapping body; extend down a visual line, then back up. The edge check
    // must measure the moving focus caret, not the whole selection — otherwise the
    // extended range's top sits at the body top and Shift+ArrowUp is wrongly
    // blocked as if at the leading edge instead of shrinking the selection.
    const longBody = 'wordy '.repeat(60).trim();
    await addBody(page, 'note1', longBody);

    await setCaretAtText(page, longBody, 0);
    // Extend two visual lines down so the focus is well past the leading line and
    // the selection's union spans the body top — the case that exposed the bug.
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Shift+ArrowDown');
    const extended = await page.evaluate(() => globalThis.getSelection()?.toString().length ?? 0);
    expect(extended).toBeGreaterThan(0);

    await page.keyboard.press('Shift+ArrowUp');
    const shrunk = await page.evaluate(() => globalThis.getSelection()?.toString().length ?? 0);

    // The focus moved back up (selection shrank) and stayed in the body — not
    // blocked at a leading edge misread from the whole selection's bounds.
    expect(await focusInBody(page)).toBe(true);
    expect(shrunk).toBeLessThan(extended);
  });

  test('ArrowDown at the end of a document holding only a body adds its first note', async ({ page, editor }) => {
    await editor.load(editorState(note('intro', 1, [text('intro')], { marker: 'block' })));
    await setCaretAtText(page, 'intro', Number.POSITIVE_INFINITY);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.type('first');

    expect(await caretInBody(page)).toBe(false);
    await expect(editor).toMatchOutline(`
      - first
    `);
  });

  test('Escape in the body before the first note returns to the end of the document title', async ({ page, editor }) => {
    await editor.load(editorState(note('intro', 1, [text('intro')], { marker: 'block' })));
    await setCaretAtText(page, 'intro', 0);
    await page.keyboard.press('Escape');

    const name = page.getByRole('textbox', { name: 'Notebook name' });
    await expect(name).toBeFocused();
    expect(await name.evaluate((input: HTMLInputElement) => input.selectionStart === input.value.length)).toBe(true);
  });

  test('Shift+Enter in a body returns to the end of its note, and again to the end of the body', async ({ page, editor }) => {
    await editor.load('flat');
    await addBody(page, 'note1', 'thebody');

    await page.keyboard.press('Shift+Enter');
    expect(await caretInBody(page)).toBe(false);
    await page.keyboard.type('!');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('?');

    await expect(editor).toMatchOutline(`
      - note1!
        > thebody?
      - note2
      - note3
    `);
  });

  test('Shift+Enter in the body before the first note returns to the end of the document title', async ({ page, editor }) => {
    await editor.load(editorState(note('intro', 1, [text('intro')], { marker: 'block' })));
    await setCaretAtText(page, 'intro', 0);
    await page.keyboard.press('Shift+Enter');

    const name = page.getByRole('textbox', { name: 'Notebook name' });
    await expect(name).toBeFocused();
    expect(await name.evaluate((input: HTMLInputElement) => input.selectionStart === input.value.length)).toBe(true);
    await expect(editorLocator(page).locator('.note-body')).toHaveText('intro');
  });
});
