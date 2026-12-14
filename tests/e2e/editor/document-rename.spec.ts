import type { Buffer } from 'node:buffer';
import { expect, isolatedTest as test } from '#editor/fixtures';
import { editorLocator, homeView, homeZoomBreadcrumb, noteRow, setCaretAtText } from '#editor/locators';
import { setExpectedConsoleIssues } from '#e2e/fixtures';
import { callNotes } from '../_support/documents';
import { waitForSynced } from './_support/bridge';
import { editorState, note, text } from '#tests-common/editor-states';

test.describe('Document rename', () => {
  test.describe('pointing at the title', () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

    for (const gesture of ['click', 'tap'] as const) {
      test(`inserts at the first ${gesture} in a wrapped title`, async ({ page, editor }) => {
        await editor.load('basic');
        const original = 'Summer plans for a weekend on the coast and a 🚂  trip home';
        await callNotes(page, [{ op: 'setText', target: editor.docId, text: original }]);
        const title = page.getByRole('button', { name: /Rename notebook: Summer plans/u });
        await title.scrollIntoViewIfNeeded();
        const point = await title.evaluate((button) => {
          const text = button.querySelector('span')!.firstChild!;
          const start = text.textContent!.indexOf('trip');
          const range = document.createRange();
          range.setStart(text, start);
          range.setEnd(text, start + 1);
          const rect = range.getBoundingClientRect();
          return { x: rect.left + 1, y: rect.top + rect.height / 2 };
        });
        if (gesture === 'click') await page.mouse.click(point.x, point.y);
        else await page.touchscreen.tap(point.x, point.y);
        const field = page.getByRole('textbox', { name: 'Notebook name' });
        await expect(field).toBeFocused();
        await page.keyboard.insertText('rail ');
        await expect(field).toHaveValue(original.replace('trip', 'rail trip'));
      });
    }
  });

  test('continues from the blank space after the title into a new first note', async ({ page, editor }) => {
    await editor.load('basic');
    const title = page.getByRole('button', { name: /^Rename notebook:/u });
    const original = await title.innerText();
    const point = await title.evaluate(button => {
      const range = document.createRange();
      range.selectNodeContents(button);
      const rect = range.getBoundingClientRect();
      return { x: rect.right + 20, y: rect.top + rect.height / 2 };
    });
    await page.mouse.click(point.x, point.y);
    const name = page.getByRole('textbox', { name: 'Notebook name' });
    await expect(name).toBeFocused();
    await page.keyboard.insertText(' updated');
    await expect(name).toHaveValue(`${original} updated`);
    await name.press('Enter');
    await expect(editorLocator(page).getByRole('textbox', { name: 'Outline' })).toBeFocused();
    await page.keyboard.type('First idea');
    await expect(page.getByRole('heading', { name: `${original} updated` })).toBeVisible();
    await expect(editor).toMatchOutline(`
      - First idea
      - note1
          - note2
      - note3
    `);
  });

  test('selects the dragged title text before entering rename and navigates to the first note and back', async ({ page, editor }) => {
    await editor.load('basic');
    await callNotes(page, [{ op: 'setText', target: editor.docId, text: 'Weekend plans' }]);
    const title = page.getByRole('button', { name: 'Rename notebook: Weekend plans' });
    const bounds = await title.evaluate(button => {
      const range = document.createRange();
      range.setStart(button.querySelector('span')!.firstChild!, 8);
      range.setEnd(button.querySelector('span')!.firstChild!, 13);
      const rect = range.getBoundingClientRect();
      return { left: rect.left, right: rect.right - 1, y: rect.top + rect.height / 2 };
    });
    await page.mouse.move(bounds.right, bounds.y);
    await page.mouse.down();
    await page.mouse.move(bounds.left, bounds.y, { steps: 6 });
    expect(await page.evaluate(() => getSelection()?.toString())).toBe('plans');
    await page.mouse.up();
    const name = page.getByRole('textbox', { name: 'Notebook name' });
    await expect(name).toBeFocused();
    await page.keyboard.insertText('ideas');
    await expect(name).toHaveValue('Weekend ideas');
    await name.press('ArrowDown');
    await expect(editorLocator(page).getByRole('textbox', { name: 'Outline' })).toBeFocused();
    await page.keyboard.insertText('First ');
    await expect(noteRow(page, 'First note1')).toBeVisible();
    await page.keyboard.press('ArrowUp');
    await expect(name).toBeFocused();
    await page.keyboard.insertText('!');
    await expect(name).toHaveValue('Weekend ideas!');
  });

  test('creates the first note only after a failed title save is retried successfully', async ({ page, editor }) => {
    await editor.load('basic');
    const before = await editor.getEditorState();
    await page.getByRole('button', { name: 'Rename notebook' }).click();
    const name = page.getByRole('textbox', { name: 'Notebook name' });
    await name.fill('Weekend');
    await page.route('**/api/notes', route => route.abort(), { times: 1 });
    setExpectedConsoleIssues(page, ['net::ERR_FAILED'], { mode: 'contains' });
    await name.press('Enter');
    await expect(page.getByRole('alert')).toHaveText('Name wasn’t saved.');
    await expect(name).toHaveValue('Weekend');
    expect(await editor.getEditorState()).toEqual(before);
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(editorLocator(page).getByRole('textbox', { name: 'Outline' })).toBeFocused();
    await page.keyboard.type('Recovered');
    await expect(editor).toMatchOutline(`
      - Recovered
      - note1
          - note2
      - note3
    `);
  });

  test('saves from the middle of the title without inserting', async ({ page, editor }) => {
    await editor.load('basic');
    const before = await editor.getEditorState();
    const title = page.getByRole('button', { name: /^Rename notebook:/u });
    await title.click();
    const name = page.getByRole('textbox', { name: 'Notebook name' });
    await name.fill('Weekend');
    await name.press('ArrowLeft');
    await name.press('Enter');
    await expect(title).toBeFocused();
    expect(await editor.getEditorState()).toEqual(before);
  });

  test('saves and adds a first note when Down finds no note to move to', async ({ page, editor }) => {
    await editor.load(editorState(note('intro', 1, [text('intro')], { marker: 'block' })));
    await page.getByRole('button', { name: /^Rename notebook:/u }).click();
    const name = page.getByRole('textbox', { name: 'Notebook name' });
    await name.fill('Intro only');
    await name.press('ArrowDown');
    await expect(page.getByRole('button', { name: 'Rename notebook: Intro only' })).toBeVisible();
    await page.keyboard.type('first');
    await expect(editor).toMatchOutline(`
      - first
    `);
  });

  test('adds the document body above the first note with Shift+Enter', async ({ page, editor }) => {
    await editor.load('flat');
    await page.getByRole('button', { name: /^Rename notebook:/u }).click();
    await page.getByRole('textbox', { name: 'Notebook name' }).press('Shift+Enter');
    await page.keyboard.type('intro');

    await expect(editorLocator(page).locator('.note-body')).toHaveText('intro');
    expect(await editorLocator(page).locator('li').first().evaluate(item => item.matches('.note-body'))).toBe(true);
    await expect(editor).toMatchOutline(`
      - note1
      - note2
      - note3
    `);
  });

  test('returns to the end of the document body with Shift+Enter after Escape leaves it', async ({ page, editor }) => {
    await editor.load('flat');
    const name = page.getByRole('textbox', { name: 'Notebook name' });
    await page.getByRole('button', { name: /^Rename notebook:/u }).click();
    await name.press('Shift+Enter');
    await page.keyboard.type('intro');
    await page.keyboard.press('Escape');
    await expect(name).toBeFocused();
    await name.press('Shift+Enter');
    await page.keyboard.type(' more');

    await expect(editorLocator(page).locator('.note-body')).toHaveText(['intro more']);
  });

  test('deletes an empty first note with Backspace and returns to the end of the title', async ({ page, editor }) => {
    await editor.load(editorState(
      note('intro', 1, [text('intro')], { marker: 'block' }),
      note('empty', 2, []),
      note('example', 3, [text('example')]),
    ));
    await setCaretAtText(page, 'example', 0);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Backspace');

    const name = page.getByRole('textbox', { name: 'Notebook name' });
    await expect(name).toBeFocused();
    expect(await name.evaluate((input: HTMLInputElement) => input.selectionStart === input.value.length)).toBe(true);
    await expect(editor).toMatchOutline(`
      - example
    `);
    await expect(editorLocator(page).locator('.note-body')).toHaveText(['intro']);
  });

  test('keeps a document\'s only note on Backspace', async ({ page, editor }) => {
    await editor.load(editorState(note('empty', 1, [])));
    await editorLocator(page).getByRole('textbox', { name: 'Outline' }).click();
    await page.keyboard.press('Backspace');

    await expect(editorLocator(page).getByRole('textbox', { name: 'Outline' })).toBeFocused();
    await expect(editor).toMatchOutline(`
      -
    `);
  });

  test('moves Up from the first note to the end of a failed draft longer than the saved name', async ({ page, editor }) => {
    await editor.load('basic');
    await page.getByRole('button', { name: 'Rename notebook' }).click();
    const name = page.getByRole('textbox', { name: 'Notebook name' });
    const draft = 'A notebook name much longer than the one already saved';
    await name.fill(draft);
    await page.route('**/api/notes', route => route.abort(), { times: 1 });
    setExpectedConsoleIssues(page, ['net::ERR_FAILED'], { mode: 'contains' });
    await name.press('Enter');
    await expect(page.getByRole('alert')).toHaveText('Name wasn’t saved.');
    await noteRow(page, 'note1').getByText('note1', { exact: true }).click();
    await page.keyboard.press('ArrowUp');
    await expect(name).toBeFocused();
    await page.keyboard.insertText('!');
    await expect(name).toHaveValue(`${draft}!`);
  });

  test('keeps Up inside a wrapped first note until the caret reaches its first line', async ({ page, editor }) => {
    await editor.load('basic');
    const row = noteRow(page, 'note1');
    await row.getByText('note1', { exact: true }).click();
    await page.keyboard.press('End');
    await page.keyboard.insertText(' wrapped'.repeat(100));
    await page.keyboard.press('ArrowUp');
    await expect(editorLocator(page).getByRole('textbox', { name: 'Outline' })).toBeFocused();
    await expect(page.getByRole('textbox', { name: 'Notebook name' })).toHaveCount(0);
  });

  test('underlines the title for keyboard focus and uses a bare caret field for editing', async ({ page, editor }) => {
    await editor.load('basic');
    const title = page.getByRole('button', { name: /^Rename notebook:/u });
    await title.hover();
    await expect(title).toHaveCSS('cursor', 'text');
    await expect(title).toHaveCSS('text-decoration-line', 'none');
    await expect(title).toHaveCSS('outline-style', 'none');

    await page.getByRole('button', { name: /^Actions for/u }).focus();
    await page.keyboard.press('Tab');
    await expect(title).toBeFocused();
    await expect(title).toHaveCSS('text-decoration-line', 'underline');
    await title.press('Enter');
    const field = page.getByRole('textbox', { name: 'Notebook name' });
    await expect(field).toBeFocused();
    await page.keyboard.insertText('Replacement');
    await expect(field).toHaveValue('Replacement');
    await expect(field).toHaveCSS('outline-style', 'none');
    await expect(field).toHaveCSS('border-top-style', 'none');

    await page.emulateMedia({ forcedColors: 'active' });
    await expect(field).toHaveCSS('outline-style', 'solid');
  });

  test('saves on clicking into a note and keeps the clicked caret', async ({ page, editor }) => {
    await editor.load('basic');
    await page.getByRole('button', { name: 'Rename notebook' }).click();
    const name = page.getByRole('textbox', { name: 'Notebook name' });
    await name.fill('  Camping  gear  ');
    const note = noteRow(page, 'note2').getByText('note2', { exact: true });
    await note.click({ position: { x: 1, y: 8 } });
    await expect(page.getByRole('heading', { name: 'Camping gear' })).toBeVisible();
    await expect(editorLocator(page).getByRole('textbox', { name: 'Outline' })).toBeFocused();
    await page.keyboard.type('Tent ');
    await expect(noteRow(page, 'Tent note2')).toBeVisible();
  });

  test('finishes one pending rename before opening Home', async ({ page, editor }) => {
    await editor.load('basic');
    let release!: () => void;
    const write = new Promise<void>((resolve) => { release = resolve; });
    let submissions = 0;
    await page.route('**/api/notes', async (route) => {
      submissions++;
      await write;
      await route.continue();
    });
    const name = page.getByRole('textbox', { name: 'Notebook name' });
    await page.getByRole('button', { name: 'Rename notebook' }).click();
    await name.fill('Weekend');
    await homeZoomBreadcrumb(page).click();
    try {
      await expect(name).toHaveAttribute('readonly', '');
    } finally {
      release();
    }
    await expect(homeView(page).getByRole('button', { name: 'Weekend', exact: true })).toBeVisible();
    expect(submissions).toBe(1);
  });

  test('retains the unsaved title on a failed click-away and retries in place', async ({ page, editor }) => {
    await editor.load('basic');
    await page.getByRole('button', { name: 'Rename notebook' }).click();
    const name = page.getByRole('textbox', { name: 'Notebook name' });
    await name.fill('Weekend');
    await page.route('**/api/notes', (route) => route.abort(), { times: 1 });
    setExpectedConsoleIssues(page, ['net::ERR_FAILED'], { mode: 'contains' });
    await homeZoomBreadcrumb(page).click();
    await expect(page.getByRole('alert')).toHaveText('Name wasn’t saved.');
    await expect(name).toHaveValue('Weekend');
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByRole('heading', { name: 'Weekend' })).toBeVisible();
  });

  test('lets a pointer user discard a blank title after validation', async ({ page, editor }) => {
    await editor.load('basic');
    const heading = page.getByRole('heading', { level: 1 });
    const openingName = await heading.innerText();
    await heading.getByRole('button').click();
    const name = page.getByRole('textbox', { name: 'Notebook name' });
    await name.fill('   ');
    await noteRow(page, 'note2').click();
    await expect(page.getByRole('alert')).toHaveText('Enter a notebook name.');
    await page.getByRole('button', { name: 'Discard' }).click();
    await expect(name).toHaveCount(0);
    await expect(heading).toHaveText(openingName);
  });

  test('leaves a notebook deleted from its header while an invalid title is open', async ({ page, editor }) => {
    await editor.load('basic');
    await page.getByRole('button', { name: 'Rename notebook' }).click();
    await page.getByRole('textbox', { name: 'Notebook name' }).fill('');
    await page.getByRole('button', { name: /^Actions for/u }).click();
    await expect(page.getByRole('alert')).toHaveText('Enter a notebook name.');
    await page.getByRole('menuitem', { name: 'Delete…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
    await expect(page).toHaveURL('/');
  });

  test('keeps a local draft through a remote rename and reveals the latest name on Escape', async ({ page, editor }) => {
    await editor.load('basic');
    const trigger = page.getByRole('button', { name: 'Rename notebook' });
    await trigger.press('Enter');
    const name = page.getByRole('textbox', { name: 'Notebook name' });
    await name.fill('Local draft');
    await callNotes(page, [{ op: 'setText', target: editor.docId, text: 'Renamed elsewhere' }]);
    await expect(page).toHaveTitle(/Renamed elsewhere/u);
    await expect(name).toHaveValue('Local draft');
    await name.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(page.getByRole('heading', { name: 'Renamed elsewhere' })).toBeVisible();
  });

  test('renames from a Home row without opening the document or changing its outline', async ({ page, editor }) => {
    await editor.load('tree');
    const originalOutline = await editor.getEditorState();
    await page.getByRole('heading', { level: 1 }).hover();
    await page.getByRole('button', { name: /^Actions for/u }).click();
    const headerMenu = page.getByRole('menu');
    await expect(headerMenu).toBeVisible();
    await expect(headerMenu.getByRole('menuitem', { name: 'Rename…' })).toHaveCount(0);
    await headerMenu.getByRole('menuitem', { name: 'Zoom out' }).click();
    await expect(page).toHaveURL('/');

    const row = homeView(page).locator(`[data-home-document-ref="${editor.docId}"]`).locator('..');
    const initialName = await row.locator('[data-home-document-ref]').innerText();
    const trigger = row.getByRole('button', { name: `Actions for ${initialName}` });

    await trigger.focus();
    await trigger.press('Enter');
    await page.getByRole('menuitem', { name: 'Rename…' }).click();
    const input = page.getByRole('textbox', { name: 'Document name' });
    await expect(input).toBeFocused();
    await input.fill('  Renamed  document  ');
    await page.getByRole('button', { name: 'Rename', exact: true }).click();

    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(row.getByRole('button', { name: 'Actions for Renamed document' })).toBeFocused();
    await expect(page).toHaveURL('/');

    await row.locator('[data-home-document-ref]').click();
    await waitForSynced(page);
    expect(await editor.getEditorState()).toEqual(originalOutline);
  });

  test('returns focus to the Home row button when the list reorders before the rename settles', async ({ page, editor }) => {
    await editor.load('basic');
    // The rename's change notice waits until its own reread is pending, so the list
    // reorders first and the dialog's close is the last update, as on a slow connection.
    let renaming = false;
    let renamed = false;
    let reread = false;
    const notices: (string | Buffer)[] = [];
    let deliver = (_notice: string | Buffer) => {};
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.routeWebSocket((url) => url.searchParams.has('document-list'), (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((message) => server.send(message));
      server.onMessage((message) => {
        if (renaming && !reread) notices.push(message);
        else socket.send(message);
      });
      deliver = (notice) => socket.send(notice);
    });
    await page.route(/\/api\/notes\/me\b/u, async (route) => {
      if (renamed && !reread) {
        reread = true;
        notices.splice(0).forEach(deliver);
        await held;
      }
      await route.continue();
    });
    await page.route('**/api/notes', async (route) => {
      renaming = true;
      const response = await route.fetch();
      renamed = true;
      await route.fulfill({ response });
    }, { times: 1 });
    await homeZoomBreadcrumb(page).click();
    const rows = homeView(page).getByRole('listitem');
    const trigger = homeView(page).locator(`[data-home-document-ref="${editor.docId}"]`).locator('..')
      .getByRole('button', { name: /^Actions for/u });

    await trigger.focus();
    await trigger.press('Enter');
    await page.getByRole('menuitem', { name: 'Rename…' }).click();
    await page.getByRole('textbox', { name: 'Document name' }).fill('Zebra');
    await page.getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(rows.last()).toContainText('Zebra');
    await expect(page.getByRole('dialog')).toBeVisible();
    release();

    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  test('discards the draft on Escape and restores focus to the invoking button', async ({ page, editor }) => {
    await editor.load('basic');
    await homeZoomBreadcrumb(page).click();

    const row = homeView(page).locator(`[data-home-document-ref="${editor.docId}"]`).locator('..');
    const initialName = await row.locator('[data-home-document-ref]').innerText();
    const trigger = row.getByRole('button', { name: `Actions for ${initialName}` });

    await row.hover();
    await trigger.click();
    await page.getByRole('menuitem', { name: 'Rename…' }).click();
    const input = page.getByRole('textbox', { name: 'Document name' });
    await input.fill('Draft name');
    await input.press('Escape');

    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(row.locator('[data-home-document-ref]')).toHaveText(initialName);
  });

  test('reports a rejected empty name and keeps the dialog open for retry', async ({ page, editor }) => {
    await editor.load('basic');
    await homeZoomBreadcrumb(page).click();

    const row = homeView(page).locator(`[data-home-document-ref="${editor.docId}"]`).locator('..');
    const initialName = await row.locator('[data-home-document-ref]').innerText();
    await row.hover();
    await row.getByRole('button', { name: `Actions for ${initialName}` }).click();
    await page.getByRole('menuitem', { name: 'Rename…' }).click();

    const input = page.getByRole('textbox', { name: 'Document name' });
    await input.fill('   ');
    await input.press('Enter');
    await expect(page.getByRole('alert')).toHaveText('Enter a notebook name.');

    await input.fill('Second attempt');
    await input.press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(row.locator('[data-home-document-ref]')).toHaveText('Second attempt');
  });
});
