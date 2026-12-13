import { focusManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocumentPath } from '#document-routes';
import { renderDocumentRoute, resetDocumentRouteHarness, serveRouteNotebooks } from '../../../../../tests/unit/_support/document-route-harness';

type Insert = (name: string) => Promise<Response> | undefined;

/** Serves notebooks named `names`; inserting one lists it unless `insert` answers instead. */
function serveNamedNotebooks(names: string[], insert?: Insert) {
  const { server, fetch } = serveRouteNotebooks(names.map((text, index) => ({ id: `w${index}`, text })));
  const list = fetch.getMockImplementation()!;
  const add = (text: string) => {
    const id = `w${server.notebooks.length}`;
    server.notebooks.push({ id, text, sharedBy: null, members: [] });
    return id;
  };
  fetch.mockImplementation(async (request: Request) => {
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/api/notes') return list(request);
    const { operations: [{ text }] } = await request.json() as { operations: [{ text: string }] };
    return await insert?.(text) ?? Response.json({ results: [{ ref: add(text) }], changes: [], revision: null, dryRun: false });
  });
  return { notebooks: () => server.notebooks, add, inserts: () => fetch.mock.calls.filter(([request]) => request.method === 'POST').length };
}

async function openCreation() {
  const trigger = await screen.findByRole('button', { name: 'New notebook' });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = await screen.findByRole('dialog', { name: 'New notebook' });
  const input = within(dialog).getByRole<HTMLInputElement>('textbox', { name: 'Notebook name' });
  return { dialog, input, trigger };
}

describe('home notebook creation', () => {
  beforeEach(resetDocumentRouteHarness);
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    focusManager.setFocused(undefined);
  });

  it.each([
    { names: [], suggestion: 'Untitled notebook' },
    { names: ['Untitled notebook'], suggestion: 'Untitled notebook 1' },
    { names: ['Untitled notebook', 'Untitled notebook 1'], suggestion: 'Untitled notebook 2' },
    { names: ['Untitled notebook', 'Untitled notebook 2'], suggestion: 'Untitled notebook 1' },
    { names: [' untitled notebook ', 'UNTITLED NOTEBOOK 1'], suggestion: 'Untitled notebook 2' },
  ])('selects $suggestion against the existing names $names', async ({ names, suggestion }) => {
    const server = serveNamedNotebooks(names);
    const router = renderDocumentRoute('/');
    if (names.length > 0) await screen.findByRole('button', { name: names.at(-1)!.trim() });
    const { input } = await openCreation();

    expect(input).toHaveFocus();
    expect(input).toHaveValue(suggestion);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, suggestion.length]);
    expect(server.notebooks()).toHaveLength(names.length);
    expect(router.state.location.pathname).toBe('/');
  });

  it.each(['Cancel', 'Escape'])('discards the draft with %s and restores the New action', async (action) => {
    const server = serveNamedNotebooks(['Trip']);
    const router = renderDocumentRoute('/');
    const { dialog, input, trigger } = await openCreation();
    fireEvent.change(input, { target: { value: 'Draft only' } });
    if (action === 'Cancel') fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    else fireEvent.keyDown(input, { key: 'Escape' });

    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(server.notebooks()).toHaveLength(1);
    expect(router.state.location.pathname).toBe('/');
  });

  it('rejects a blank name inline before creating a trimmed custom name with interior spaces', async () => {
    const server = serveNamedNotebooks(['Trip']);
    const router = renderDocumentRoute('/');
    const { dialog, input } = await openCreation();
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create notebook' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Enter a notebook name.');
    expect(server.inserts()).toBe(0);
    expect(router.state.location.pathname).toBe('/');

    fireEvent.change(input, { target: { value: '  Project  notes  ' } });
    expect(within(dialog).queryByRole('alert')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create notebook' }));

    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    const created = server.notebooks().find((notebook) => notebook.text === 'Project  notes')!;
    expect(server.notebooks()).toHaveLength(2);
    await waitFor(() => expect(router.state.location.pathname).toBe(createDocumentPath(created.id)));
  });

  it('accepts an existing custom name instead of changing it to a unique suggestion', async () => {
    const server = serveNamedNotebooks(['Trip']);
    renderDocumentRoute('/');
    const { dialog, input } = await openCreation();
    fireEvent.change(input, { target: { value: 'Trip' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create notebook' }));

    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(server.notebooks().filter((notebook) => notebook.text === 'Trip')).toHaveLength(2);
  });

  it('prevents Enter from submitting during input-method composition', async () => {
    const server = serveNamedNotebooks(['Trip']);
    const router = renderDocumentRoute('/');
    const { input } = await openCreation();
    const enter = new KeyboardEvent('keydown', {
      key: 'Enter', isComposing: true, bubbles: true, cancelable: true,
    });
    fireEvent(input, enter);

    expect(enter.defaultPrevented).toBe(true);
    expect(server.inserts()).toBe(0);
    expect(router.state.location.pathname).toBe('/');
  });

  it('keeps the suggestion and edited draft stable when the notebook list changes', async () => {
    const server = serveNamedNotebooks(['Trip']);
    renderDocumentRoute('/');
    const { input } = await openCreation();
    const relist = async (name: string) => {
      server.add(name);
      act(() => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });
      await screen.findByRole('button', { name, hidden: true });
    };

    await relist('Untitled notebook');
    expect(input).toHaveValue('Untitled notebook');

    fireEvent.change(input, { target: { value: 'My draft' } });
    await relist('My draft');
    expect(input).toHaveValue('My draft');
  });

  it('locks a pending creation, keeps a rejected draft, and retries once', async () => {
    let rejectCreation!: () => void;
    let refused = false;
    const server = serveNamedNotebooks(['Trip'], () => {
      if (refused) return;
      refused = true;
      return new Promise((resolve) => {
        rejectCreation = () => resolve(Response.json({ message: 'Server unavailable. Try again.' }, { status: 503 }));
      });
    });
    const router = renderDocumentRoute('/');
    const { dialog, input } = await openCreation();
    fireEvent.change(input, { target: { value: 'Retry this name' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create notebook' }));

    expect(input).toHaveAttribute('readonly');
    expect(input).toHaveFocus();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeDisabled();
    expect(within(dialog).getByRole('status')).toHaveTextContent('Creating…');
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.submit(input.closest('form')!);
    expect(dialog).toBeInTheDocument();
    await waitFor(() => expect(server.inserts()).toBe(1));

    act(() => rejectCreation());
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Couldn’t create the notebook. Try again.');
    expect(input).not.toHaveAttribute('readonly');
    expect(input).toHaveFocus();
    expect(input).toHaveValue('Retry this name');
    expect(server.notebooks()).toHaveLength(1);
    expect(router.state.location.pathname).toBe('/');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Create notebook' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(server.notebooks().map((notebook) => notebook.text)).toEqual(['Trip', 'Retry this name']);
    expect(server.inserts()).toBe(2);
  });
});
