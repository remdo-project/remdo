import { focusManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocumentPath } from '#document-routes';
import { renderDocumentRoute, resetDocumentRouteHarness, serveRouteWorkspaces } from '../../../../../tests/unit/_support/document-route-harness';

type Insert = (name: string) => Promise<Response> | undefined;

/** Serves workspaces named `names`; inserting one lists it unless `insert` answers instead. */
function serveNamedWorkspaces(names: string[], insert?: Insert) {
  const { server, fetch } = serveRouteWorkspaces(names.map((text, index) => ({ id: `w${index}`, text })));
  const list = fetch.getMockImplementation()!;
  const add = (text: string) => {
    const id = `w${server.workspaces.length}`;
    server.workspaces.push({ id, text, sharedBy: null, members: [] });
    return id;
  };
  fetch.mockImplementation(async (request: Request) => {
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/api/notes') return list(request);
    const { operations: [{ text }] } = await request.json() as { operations: [{ text: string }] };
    return await insert?.(text) ?? Response.json({ results: [{ ref: add(text) }], changes: [], revision: null, dryRun: false });
  });
  return { workspaces: () => server.workspaces, add, inserts: () => fetch.mock.calls.filter(([request]) => request.method === 'POST').length };
}

async function openCreation() {
  const trigger = await screen.findByRole('button', { name: 'New workspace' });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = await screen.findByRole('dialog', { name: 'New workspace' });
  const input = within(dialog).getByRole<HTMLInputElement>('textbox', { name: 'Workspace name' });
  return { dialog, input, trigger };
}

describe('home workspace creation', () => {
  beforeEach(resetDocumentRouteHarness);
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    focusManager.setFocused(undefined);
  });

  it.each([
    { names: [], suggestion: 'New Workspace' },
    { names: ['New Workspace'], suggestion: 'New Workspace 1' },
    { names: ['New Workspace', 'New Workspace 1'], suggestion: 'New Workspace 2' },
    { names: ['New Workspace', 'New Workspace 2'], suggestion: 'New Workspace 1' },
    { names: [' new workspace ', 'NEW WORKSPACE 1'], suggestion: 'New Workspace 2' },
  ])('selects $suggestion against the existing names $names', async ({ names, suggestion }) => {
    const server = serveNamedWorkspaces(names);
    const router = renderDocumentRoute('/');
    if (names.length > 0) await screen.findByRole('button', { name: names.at(-1)!.trim() });
    const { input } = await openCreation();

    expect(input).toHaveFocus();
    expect(input).toHaveValue(suggestion);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, suggestion.length]);
    expect(server.workspaces()).toHaveLength(names.length);
    expect(router.state.location.pathname).toBe('/');
  });

  it.each(['Cancel', 'Escape'])('discards the draft with %s and restores the New action', async (action) => {
    const server = serveNamedWorkspaces(['Trip']);
    const router = renderDocumentRoute('/');
    const { dialog, input, trigger } = await openCreation();
    fireEvent.change(input, { target: { value: 'Draft only' } });
    if (action === 'Cancel') fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    else fireEvent.keyDown(input, { key: 'Escape' });

    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(server.workspaces()).toHaveLength(1);
    expect(router.state.location.pathname).toBe('/');
  });

  it('rejects a blank name inline before creating a trimmed custom name with interior spaces', async () => {
    const server = serveNamedWorkspaces(['Trip']);
    const router = renderDocumentRoute('/');
    const { dialog, input } = await openCreation();
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create workspace' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Enter a workspace name.');
    expect(server.inserts()).toBe(0);
    expect(router.state.location.pathname).toBe('/');

    fireEvent.change(input, { target: { value: '  Project  notes  ' } });
    expect(within(dialog).queryByRole('alert')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create workspace' }));

    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    const created = server.workspaces().find((workspace) => workspace.text === 'Project  notes')!;
    expect(server.workspaces()).toHaveLength(2);
    await waitFor(() => expect(router.state.location.pathname).toBe(createDocumentPath(created.id)));
  });

  it('accepts an existing custom name instead of changing it to a unique suggestion', async () => {
    const server = serveNamedWorkspaces(['Trip']);
    renderDocumentRoute('/');
    const { dialog, input } = await openCreation();
    fireEvent.change(input, { target: { value: 'Trip' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create workspace' }));

    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(server.workspaces().filter((workspace) => workspace.text === 'Trip')).toHaveLength(2);
  });

  it('prevents Enter from submitting during input-method composition', async () => {
    const server = serveNamedWorkspaces(['Trip']);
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

  it('keeps the suggestion and edited draft stable when the workspace list changes', async () => {
    const server = serveNamedWorkspaces(['Trip']);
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

    await relist('New Workspace');
    expect(input).toHaveValue('New Workspace');

    fireEvent.change(input, { target: { value: 'My draft' } });
    await relist('My draft');
    expect(input).toHaveValue('My draft');
  });

  it('locks a pending creation, keeps a rejected draft, and retries once', async () => {
    let rejectCreation!: () => void;
    let refused = false;
    const server = serveNamedWorkspaces(['Trip'], () => {
      if (refused) return;
      refused = true;
      return new Promise((resolve) => {
        rejectCreation = () => resolve(Response.json({ message: 'Server unavailable. Try again.' }, { status: 503 }));
      });
    });
    const router = renderDocumentRoute('/');
    const { dialog, input } = await openCreation();
    fireEvent.change(input, { target: { value: 'Retry this name' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create workspace' }));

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
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Server unavailable. Try again.');
    expect(input).not.toHaveAttribute('readonly');
    expect(input).toHaveFocus();
    expect(input).toHaveValue('Retry this name');
    expect(server.workspaces()).toHaveLength(1);
    expect(router.state.location.pathname).toBe('/');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Create workspace' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(server.workspaces().map((workspace) => workspace.text)).toEqual(['Trip', 'Retry this name']);
    expect(server.inserts()).toBe(2);
  });
});
