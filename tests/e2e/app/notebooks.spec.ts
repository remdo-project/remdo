import { OutgoingMessage } from '@hocuspocus/server';
import { Buffer } from 'node:buffer';
import type { Page, WebSocketRoute } from '@playwright/test';
import { allowUnauthorizedNetwork, expect, setExpectedConsoleIssues, signOutFromHeader, test } from '#e2e/fixtures';
import { notebookRoom } from '#platform/net/notebook-room';
import { encodePersistenceMessage } from '#platform/net/persistence-barrier';
import type { PersistenceMessage } from '#platform/net/persistence-barrier';
import { createDocumentPath } from '#document-routes';
import { ensureReady } from '../editor/_support/bridge';
import { clearZoom, noteRow, setCaretAtText, zoomRoot } from '../editor/_support/locators';
import { openNoteMenu } from '../editor/_support/menu';
import { accountNotebooks, callNotes, createUserNotebook } from '../_support/documents';

async function notebookRef(page: Page, name: string): Promise<string> {
  return (await accountNotebooks(page)).find(({ text }) => text === name)!.ref;
}

async function readme(page: Page, notebook: string): Promise<string> {
  const read = await (await page.request.get(`/api/notes/${encodeURIComponent(`${notebook}/README.md`)}?content=true`)).json() as { content?: string };
  return read.content ?? '';
}

async function openNotebook(page: Page, name: string) {
  await page.goto('/');
  await page.getByRole('list', { name: 'Notebooks', exact: true }).getByRole('button', { name, exact: true }).click();
  const outline = page.getByRole('textbox', { name: 'Outline' });
  await expect(outline).toHaveAttribute('contenteditable', 'true');
  await ensureReady(page);
  return outline;
}

test('a notebook opens from Home as its document, saves, renames and deletes', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New notebook', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'New notebook' });
  await create.getByRole('textbox', { name: 'Notebook name' }).fill('Lisbon trip');
  await create.getByRole('button', { name: 'Create notebook' }).click();

  await expect(page.getByRole('heading', { name: 'Lisbon trip', level: 1 })).toBeVisible();
  const outline = page.getByRole('textbox', { name: 'Outline' });
  await expect(outline).toHaveAttribute('contenteditable', 'true');
  await ensureReady(page);
  // The caret lands in the outline.
  await page.keyboard.type('Flights');
  const notebook = await notebookRef(page, 'Lisbon trip');
  // The hub saves up to five seconds after an edit, then Django commits the file.
  await expect.poll(() => readme(page, notebook), { timeout: 15_000 }).toBe('- Flights\n');

  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('button', { name: 'Home' }).click();
  const notebookList = page.getByRole('list', { name: 'Notebooks', exact: true });
  await notebookList.getByRole('button', { name: 'Lisbon trip', exact: true }).click();
  await expect(outline.locator('li.list-item').filter({ hasText: 'Flights' })).toHaveCount(1);

  await page.getByRole('button', { name: 'Rename notebook' }).click();
  const rename = page.getByRole('textbox', { name: 'Notebook name' });
  await rename.fill('Lisbon 2027');
  await rename.press('Tab');
  await expect(page.getByRole('heading', { name: 'Lisbon 2027', level: 1 })).toBeVisible();

  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('button', { name: 'Home' }).click();
  const row = notebookList.getByRole('listitem').filter({ hasText: 'Lisbon 2027' });
  await row.hover();
  await row.getByRole('button', { name: 'Actions for Lisbon 2027' }).click();
  await page.getByRole('menuitem', { name: 'Delete…' }).click();
  await page.getByRole('dialog', { name: 'Delete “Lisbon 2027”?' }).getByRole('button', { name: 'Delete' }).click();

  await expect(notebookList.getByRole('button', { name: 'Lisbon 2027' })).toHaveCount(0);
  expect((await accountNotebooks(page)).map(({ text }) => text)).toEqual(['My notebook']);
});

test('a notebook opens at its URL, and a note in it at its zoom URL', async ({ page }) => {
  const created = await callNotes(page, [{ op: 'insert', parent: 'me', kind: 'notebook', text: 'Lisbon', content: '- Day one\n    - Alfama\n- Day two\n' }]);
  const notebook = String(created.results[0]!.ref);
  await openNotebook(page, 'Lisbon');
  await expect(page).toHaveURL(createDocumentPath(notebook));

  const menu = await openNoteMenu(page, 'Day one');
  await menu.item('zoom').click();
  await expect(page).toHaveURL(new RegExp(`${createDocumentPath(notebook)}_\\w+$`, 'u'));
  const current = zoomRoot(page);
  await expect(current).toHaveText('Day one');
  await page.reload();
  await expect(current).toHaveText('Day one');
  await expect(noteRow(page, 'Alfama')).toBeVisible();
  await expect(noteRow(page, 'Day two')).toBeHidden();

  await clearZoom(page);
  await expect(page).toHaveURL(createDocumentPath(notebook));
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('button', { name: 'Home' }).click();
  await expect(page).toHaveURL('/');
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Lisbon', level: 1 })).toBeVisible();
});

test('a notebook document searches its notes, then on Cmd/Ctrl+K the names of other notebooks', async ({ page }) => {
  const created = await callNotes(page, [
    { op: 'insert', parent: 'me', kind: 'notebook', text: 'Porto', content: '- Day one\n    - Ribeira\n- Day two\n' },
    { op: 'insert', parent: 'me', kind: 'notebook', text: 'Porto wine tour' },
  ]);
  const notebook = String(created.results[0]!.ref);
  const other = String(created.results[1]!.ref);
  const outline = await openNotebook(page, 'Porto');
  await page.getByRole('button', { name: 'Keyboard reference' }).click();
  await expect(page.getByRole('dialog', { name: 'Keyboard reference' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(outline).toBeFocused();
  const sourceToggle = page.getByRole('button', { name: 'Markdown source' });
  await sourceToggle.click();
  const source = page.locator('.notebook-document-source');
  await expect(source).toBeVisible();

  await page.keyboard.press('ControlOrMeta+f');
  const search = page.getByRole('combobox', { name: 'Search document' });
  await expect(search).toBeFocused();
  await expect(source).toBeHidden();
  await expect(sourceToggle).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(outline).toBeFocused();
  await expect(source).toBeVisible();

  await page.keyboard.press('ControlOrMeta+f');
  await expect(search).toBeFocused();
  await page.keyboard.type('ribeira');
  await expect(page.locator('[data-search-result-item]')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`${createDocumentPath(notebook)}_\\w+$`, 'u'));
  await expect(zoomRoot(page)).toHaveText('Ribeira');

  await outline.focus();
  await page.keyboard.press('ControlOrMeta+K');
  await expect(search).toBeFocused();
  await page.keyboard.type('porto');
  await expect(page.locator('[data-search-result-item]')).toHaveText(['Porto wine tourNotebook']);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(createDocumentPath(other));
  await expect(page.getByRole('heading', { name: 'Porto wine tour', level: 1 })).toBeVisible();
  await expect(outline).toBeFocused();
});

test('Home follows a notebook made elsewhere', async ({ page }) => {
  await page.goto('/');
  const notebookList = page.getByRole('list', { name: 'Notebooks', exact: true });
  await expect(page.getByRole('button', { name: 'New notebook', exact: true })).toBeVisible();

  await callNotes(page, [{ op: 'insert', parent: 'me', kind: 'notebook', text: 'From an agent', content: '- a\n' }]);
  await notebookList.getByRole('button', { name: 'From an agent', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Outline' }).locator('li.list-item').filter({ hasText: 'a' })).toHaveCount(1);
});

test('a notebook document opens as an editable outline of its Markdown', async ({ page }) => {
  await callNotes(page, [{
    op: 'insert', parent: 'me', kind: 'notebook', text: 'Outline',
    content: '# Trip\n\nFour days.\n\n1. Alfama\n2. Belém\n- [x] Book flights\n',
  }]);
  await page.goto('/');
  await page.getByRole('list', { name: 'Notebooks', exact: true }).getByRole('button', { name: 'Outline', exact: true }).click();

  const outline = page.getByRole('textbox', { name: 'Outline' });
  await expect(outline).toHaveAttribute('contenteditable', 'true');
  const note = (text: string) => outline.locator('li.list-item:not(.list-nested-item)').filter({ hasText: text }).first();
  await expect(note('Trip')).toHaveAttribute('data-heading-level', '1');
  await expect(note('Four days.')).toHaveAttribute('data-marker', 'block');
  await expect(note('Alfama')).toHaveAttribute('data-number', '1');
  await expect(note('Belém')).toHaveAttribute('data-number', '2');
  await expect(note('Book flights')).toHaveAttribute('data-note-checked', 'true');
  await expect(note('Book flights')).toHaveAttribute('aria-checked', 'true');
});

test('a notebook document keeps what was typed while its room was unreachable and saves it once reachable', async ({ page }) => {
  const created = await callNotes(page, [{ op: 'insert', parent: 'me', kind: 'notebook', text: 'Offline', content: '- a\n' }]);
  const notebook = String(created.results[0]!.ref);
  let reachable = true;
  const connections: Array<{ close: () => Promise<void> }> = [];
  await page.routeWebSocket('**/collaboration', (socket) => {
    if (!reachable) {
      void socket.close({ code: 1000, reason: 'unreachable' });
      return;
    }
    connections.push(socket, socket.connectToServer());
  });
  await page.goto('/');
  const notebookList = page.getByRole('list', { name: 'Notebooks', exact: true });
  await notebookList.getByRole('button', { name: 'Offline', exact: true }).click();
  await expect(noteRow(page, 'a')).toHaveCount(1);
  await ensureReady(page);

  reachable = false;
  for (const connection of connections.splice(0)) await connection.close();
  await setCaretAtText(page, 'a', Number.POSITIVE_INFINITY);
  await page.keyboard.type(' typed offline');
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('button', { name: 'Home' }).click();
  await notebookList.getByRole('button', { name: 'Offline', exact: true }).click();
  await expect(noteRow(page, 'a typed offline')).toHaveCount(1);

  reachable = true;
  await page.evaluate(() => globalThis.dispatchEvent(new Event('online')));
  await expect.poll(() => readme(page, notebook), { timeout: 30_000 }).toBe('- a typed offline\n');
});

function sendPersistenceMessage(socket: WebSocketRoute, room: string, message: PersistenceMessage) {
  socket.send(Buffer.from(new OutgoingMessage(room).writeStateless(encodePersistenceMessage(message)).toUint8Array()));
}

type PersistAnswer = (id: number, reply: (message: PersistenceMessage) => void) => boolean;

/** Routes each connection to the hub, letting a test drop what the page sends or answer its save requests. */
async function routeHub(page: Page, room: string, answerPersist: PersistAnswer = () => false) {
  const dropping = new Set<WebSocketRoute>();
  const sockets: WebSocketRoute[] = [];
  let droppingLater = false;
  await page.routeWebSocket('**/collaboration', socket => {
    sockets.push(socket);
    const hub = socket.connectToServer();
    socket.onMessage(frame => {
      if (droppingLater || dropping.has(socket)) return;
      const persist = /"type":"persist","id":(\d+)/u.exec(frame.toString())?.[1];
      if (persist && answerPersist(Number(persist), message => sendPersistenceMessage(socket, room, message))) return;
      hub.send(frame);
    });
  });
  return {
    /** Drops what the page's open connections send from now on, and with `later`, what its later ones send. */
    dropSent: (later = false) => {
      for (const socket of sockets) dropping.add(socket);
      droppingLater = later;
    },
    send: (message: PersistenceMessage) => sendPersistenceMessage(sockets.at(-1)!, room, message),
  };
}

async function openRefusedNotebook(page: Page, name: string, answerPersist?: PersistAnswer) {
  const id = await createUserNotebook(page, name, '- Flights\n');
  const hub = await routeHub(page, notebookRoom(id), answerPersist);
  await openNotebook(page, name);
  await expect(page.locator('.collab-status')).toHaveAttribute('aria-label', 'Notebook status. Saved');
  // Supply the hub's refusal at the socket boundary without making a ten-megabyte fixture.
  hub.send({ type: 'save-refused', code: 'TOO_LARGE' });
  await expect(page.getByRole('region', { name: 'Changes aren’t saved' }).getByText('This notebook is too large to save. Remove some notes.')).toBeVisible();
  return { sendToBrowser: hub.send };
}

async function typeUnsent(page: Page, name: string, text: string, { unreachable = false } = {}) {
  const id = await createUserNotebook(page, name, '- Flights\n');
  const hub = await routeHub(page, notebookRoom(id));
  await openNotebook(page, name);
  await expect(page.locator('.collab-status')).toHaveAttribute('aria-label', 'Notebook status. Saved');
  hub.dropSent(unreachable);
  await setCaretAtText(page, 'Flights', Number.POSITIVE_INFINITY);
  await page.keyboard.type(text);
  return id;
}

test('sign-out saves edits the server has not received before offering to sign out', async ({ page }) => {
  const id = await typeUnsent(page, 'Unsent notes', ' booked');

  await page.getByRole('link', { name: 'Logout', exact: true }).click();

  const signOut = page.getByRole('button', { name: 'Sign out', exact: true });
  await expect(signOut).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect.poll(() => readme(page, id)).toBe('- Flights booked\n');
  allowUnauthorizedNetwork(page);
  await signOut.click();
  await expect(page.getByRole('status')).toContainText('You’re signed out');
});

test('sign-out discards edits it is still saving and leaves no record of them', async ({ page }) => {
  await typeUnsent(page, 'Slow notes', ' booked', { unreachable: true });

  await page.getByRole('link', { name: 'Logout', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Slow notes · Saving…');
  allowUnauthorizedNetwork(page);
  await page.getByRole('button', { name: 'Discard changes and sign out', exact: true }).click();

  await expect(page.getByRole('status')).toContainText('You’re signed out');
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('remdo-unsynced:')))).toEqual([]);
});

test('sign-out leaves another tab\'s unsent edits to it and saves them once it closes', async ({ page, context }) => {
  const editor = await context.newPage();
  const id = await typeUnsent(editor, 'Shared notes', ' booked');
  await page.goto('/sign-out/');

  await expect(page.getByRole('status')).toContainText('Shared notes · Not saved yet by another open tab');
  await editor.close();

  const signOut = page.getByRole('button', { name: 'Sign out', exact: true });
  await expect(signOut).toBeEnabled({ timeout: 15_000 });
  await expect.poll(() => readme(page, id)).toBe('- Flights booked\n');
});

test('sign-out names a notebook the server keeps refusing and links to it', async ({ page }) => {
  test.slow();
  const name = 'Travel notes';
  let refusing = true;
  await openRefusedNotebook(page, name, (persist, reply) => {
    if (!refusing) return false;
    reply({ type: 'save-refused', code: 'TOO_LARGE' });
    reply({ type: 'persist-failed', id: persist });
    return true;
  });

  await page.getByRole('link', { name: 'Logout', exact: true }).click();
  const warning = page.getByRole('status');
  await expect(warning).toContainText(`${name} · Not saved · too large to save`);
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toHaveCount(0);

  refusing = false;
  await warning.getByRole('link', { name }).click();
  await expect(page.locator('.collab-status')).toHaveAttribute('aria-label', 'Notebook status. Saved');
  await expect(page.getByRole('region', { name: 'Changes aren’t saved' }).getByText('This notebook is too large to save. Remove some notes.')).toBeHidden();
  allowUnauthorizedNetwork(page);
  await signOutFromHeader(page);
  await expect(page.getByRole('status')).toContainText('You’re signed out');
});

test('shows a save refusal above an independent refresh warning and keeps it visible after Retry', async ({ page }) => {
  await openRefusedNotebook(page, 'Trip with notices');
  setExpectedConsoleIssues(page, ['net::ERR_FAILED'], { mode: 'allowContains' });
  await page.route('**/api/notebooks', route => route.abort('failed'));
  await createUserNotebook(page, 'Trigger list refresh');

  const refusal = page.getByRole('region', { name: 'Changes aren’t saved' });
  const refresh = page.getByRole('region', { name: 'Couldn’t refresh sharing details' });
  await expect(refresh).toBeVisible({ timeout: 20_000 });
  await expect(refusal).toBeVisible();
  const first = (await refusal.boundingBox())!;
  expect(first.y + first.height).toBeLessThanOrEqual((await refresh.boundingBox())!.y);

  await page.unroute('**/api/notebooks');
  await refresh.getByRole('button', { name: 'Retry' }).click();
  await expect(refresh).toHaveCount(0);
  await expect(refusal).toBeVisible();
});

test('a refused notebook stays unsaved when its recovery save fails, until a later one holds it', async ({ page }) => {
  const failedPersists: number[] = [];
  const { sendToBrowser } = await openRefusedNotebook(page, 'Retried notes', (persist, reply) => {
    if (failedPersists.length) return false;
    failedPersists.push(persist);
    reply({ type: 'persist-failed', id: persist });
    return true;
  });
  sendToBrowser({ type: 'save-refused', code: null });
  await expect.poll(() => failedPersists.length).toBe(1);
  await expect(page.getByRole('region', { name: 'Changes aren’t saved' }).getByText('This notebook is too large to save. Remove some notes.')).toBeVisible();
  await setCaretAtText(page, 'Flights', Number.POSITIVE_INFINITY);
  await page.keyboard.type(' booked');
  await expect(page.getByRole('region', { name: 'Changes aren’t saved' }).getByText('This notebook is too large to save. Remove some notes.')).toBeHidden();
});

test('a refused notebook can be discarded at sign-out while offline', async ({ page, context }) => {
  const name = 'Offline travel notes';
  await openRefusedNotebook(page, name);
  setExpectedConsoleIssues(page, ['net::ERR_INTERNET_DISCONNECTED'], { mode: 'allowContains' });
  await context.setOffline(true);
  try {
    await page.getByRole('link', { name: 'Logout', exact: true }).click();
    const warning = page.getByRole('status');
    await expect(warning).toContainText(`${name} · Not saved · this device is offline`);
    await page.getByRole('button', { name: 'Discard changes and sign out', exact: true }).click();
    await expect(page.getByText('Sign-out incomplete', { exact: true })).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});

test('the Markdown source pane follows the outline and edits it', async ({ page }) => {
  await callNotes(page, [{ op: 'insert', parent: 'me', kind: 'notebook', text: 'Source', content: '- Flights\n' }]);
  const notebook = await notebookRef(page, 'Source');
  const outline = await openNotebook(page, 'Source');

  await page.getByRole('button', { name: 'Markdown source', exact: true }).click();
  const source = page.getByRole('textbox', { name: 'Markdown' });
  await expect(source).toHaveText('- Flights');

  await outline.locator('li.list-item').filter({ hasText: 'Flights' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' to Lisbon');
  await expect(source).toHaveText('- Flights to Lisbon');

  await source.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText('\n- [ ] Hotel');
  await expect(outline.locator('li.list-item').filter({ hasText: 'Hotel' })).toHaveAttribute('aria-checked', 'false');
  // The hub saves up to five seconds after an edit, then Django commits the file.
  await expect.poll(() => readme(page, notebook), { timeout: 15_000 }).toBe('- Flights to Lisbon\n- [ ] Hotel\n');
});

test('the Markdown source pane keeps written IDs and applies typing when closed', async ({ page }) => {
  await callNotes(page, [{ op: 'insert', parent: 'me', kind: 'notebook', text: 'IDs', content: '- Flights\n- Hotel\n' }]);
  const notebook = await notebookRef(page, 'IDs');
  const outline = await openNotebook(page, 'IDs');
  const toggle = page.getByRole('button', { name: 'Markdown source', exact: true });
  await toggle.click();
  const source = page.getByRole('textbox', { name: 'Markdown' });
  await expect(source).toContainText('- Hotel');

  await source.click();
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.press('End');
  await page.keyboard.insertText('\n    - id:: k3x9');
  await expect.poll(() => readme(page, notebook), { timeout: 15_000 }).toBe('- Flights\n    - id:: k3x9\n- Hotel\n');

  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.insertText('- Flights\n- Hotel');
  await expect(page.getByRole('alert')).toContainText('k3x9');

  await page.keyboard.press('ControlOrMeta+Z');
  await expect(page.getByRole('alert')).toHaveCount(0);
  // Typing 10 MiB would take minutes, so it's pasted.
  await source.evaluate((content) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', `\n- ${'x'.repeat(1023)}`.repeat(10 * 1024));
    content.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  });
  await expect(page.getByRole('alert')).toContainText('10 MiB limit');
  await page.keyboard.press('ControlOrMeta+Z');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText('\n- Car');
  await toggle.click();
  await expect(outline.locator('li.list-item').filter({ hasText: 'Car' })).toHaveCount(1);
});

test('the Markdown source pane edits a document with bodies', async ({ page }) => {
  await callNotes(page, [{
    op: 'insert', parent: 'me', kind: 'notebook', text: 'Bodies',
    content: '# Trip\n\nFour **days**, see [map](https://example.com).\n\n1. Alfama\n2. Belém\n- [x] Book flights\n',
  }]);
  const outline = await openNotebook(page, 'Bodies');

  await page.getByRole('button', { name: 'Markdown source', exact: true }).click();
  const source = page.getByRole('textbox', { name: 'Markdown' });
  await expect(source).toContainText('Four **days**');
  await expect(source).toHaveAttribute('contenteditable', 'true');
  await expect(page.getByRole('alert')).toHaveCount(0);

  await source.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText('\n- Taxi');
  const note = (text: string) => outline.locator('li.list-item:not(.list-nested-item)').filter({ hasText: text });
  await expect(note('Taxi')).toHaveCount(1);
  await expect(note('Four days')).toHaveAttribute('data-marker', 'block');
});

test('the Markdown source pane keeps a collaborator\'s structural change', async ({ page }) => {
  await callNotes(page, [{ op: 'insert', parent: 'me', kind: 'notebook', text: 'Shared', content: '- One\n- Two\n- Three\n' }]);
  const outline = await openNotebook(page, 'Shared');
  await page.getByRole('button', { name: 'Markdown source', exact: true }).click();
  const source = page.getByRole('textbox', { name: 'Markdown' });
  const sourceLines = () => page.locator('.markdown-source .cm-line').allTextContents();
  await expect.poll(sourceLines).toEqual(['- One', '- Two', '- Three', '']);
  const collaborator = await page.context().newPage();
  const collaboratorOutline = await openNotebook(collaborator, 'Shared');

  // Holding the outline's writes keeps the source on text from before the collaborator's change.
  let held = 0;
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/text-format/write', async (route) => {
    held += 1;
    await released;
    await route.continue();
  });
  await collaboratorOutline.locator('li.list-item').filter({ hasText: 'Three' }).click();
  await collaborator.keyboard.press('Tab');
  const nestedThree = outline.locator('li.list-nested-item li.list-item').filter({ hasText: 'Three' });
  await expect(nestedThree).toHaveCount(1);
  await expect.poll(() => held).toBeGreaterThan(0);
  expect(await sourceLines()).toEqual(['- One', '- Two', '- Three', '']);

  await source.click();
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.press('End');
  await page.keyboard.insertText(' edited');

  await expect(outline.locator('li.list-item').filter({ hasText: 'One edited' })).toHaveCount(1);
  await expect(nestedThree).toHaveCount(1);
  release();
  await expect(source).toBeFocused();
  await expect.poll(sourceLines).toEqual(['- One edited', '- Two', '    - Three', '']);
});

test('the Markdown source pane keeps a note it edits folded', async ({ page }) => {
  await callNotes(page, [{ op: 'insert', parent: 'me', kind: 'notebook', text: 'Folds', content: '- Trip\n    - Day one\n- Flights\n' }]);
  const outline = await openNotebook(page, 'Folds');
  await setCaretAtText(page, 'Trip', 0);
  const menu = await openNoteMenu(page, 'Trip', { anchor: 'caret', openMethod: 'shortcut' });
  await menu.pressShortcut('f');
  await menu.expectClosed();
  const trip = outline.locator('li.list-item:not(.list-nested-item)').filter({ hasText: 'Trip' }).first();
  await expect(trip).toHaveAttribute('data-folded', 'true');

  await page.getByRole('button', { name: 'Markdown source', exact: true }).click();
  const source = page.getByRole('textbox', { name: 'Markdown' });
  await expect(source).toContainText('- Flights');
  await source.click();
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.press('End');
  await page.keyboard.insertText(' to Lisbon');
  await expect(trip).toContainText('Trip to Lisbon');
  await expect(trip).toHaveAttribute('data-folded', 'true');
});

test('the Markdown source pane retries loading the file at the next outline edit', async ({ page }) => {
  await callNotes(page, [{ op: 'insert', parent: 'me', kind: 'notebook', text: 'Retry', content: '- Flights\n' }]);
  const outline = await openNotebook(page, 'Retry');
  await page.route(/README\.md/, (route) => route.abort(), { times: 1 });
  setExpectedConsoleIssues(page, ['net::ERR_FAILED'], { mode: 'contains' });
  await page.getByRole('button', { name: 'Markdown source', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Markdown source' }).getByRole('status')).toContainText('Couldn’t load');

  await outline.locator('li.list-item').filter({ hasText: 'Flights' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' to Lisbon');
  await expect(page.getByRole('textbox', { name: 'Markdown' })).toHaveText('- Flights to Lisbon');
});
