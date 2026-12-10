import type { ReactNode } from 'react';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveCachedNotebook } from '#collaboration/save-cached-notebook';
import { clearUnsyncedLocalChanges, markDocumentUnsynced, recordSaveRefusal } from '#collaboration/unsynced-local-changes';
import { NOTEBOOK_LIST_STORAGE_KEY } from '#client/app/user-data/current-user-bootstrap-storage';
import { resetUserData } from '#client/app/user-data/user-data';
import { forgetAuthenticatedSession } from './client';
import { LOGGED_OUT_STATE_KEY, LogoutProvider } from './useLogout';
import { logoutCurrentUser } from './logout';
import SignOutRoute from './SignOutRoute';
import { TestMantineProvider } from '#tests';

vi.mock('#collaboration/save-cached-notebook', () => ({
  saveCachedNotebook: vi.fn(async () => 'saved'),
}));

vi.mock('#client/app/user-data/user-data', () => ({
  resetUserData: vi.fn(),
}));

vi.mock('./client', () => ({
  forgetAuthenticatedSession: vi.fn(),
}));

vi.mock('./logout', () => ({
  logoutCurrentUser: vi.fn(async () => {}),
}));

let deliverPeerSignOut: (() => void) | undefined;

vi.mock('./logout-broadcast', () => ({
  subscribeToSignOut: vi.fn((onSignOut: () => void) => {
    deliverPeerSignOut = onSignOut;
    return () => {
      deliverPeerSignOut = undefined;
    };
  }),
}));

const TRAVEL = 'notebook:Trvl000001';

function LocationState() {
  const location = useLocation();
  return <output>{JSON.stringify(location.state)}</output>;
}

function renderPage(extra?: ReactNode) {
  // The shared jsdom document already hosts a mounted editor, so queries are
  // scoped to this render's own container rather than the whole body.
  const container = document.createElement('div');
  document.body.append(container);
  render(
    <TestMantineProvider>
      <MemoryRouter>
        <LogoutProvider userId="owner">
          <SignOutRoute />
          {extra}
        </LogoutProvider>
      </MemoryRouter>
    </TestMantineProvider>,
    { baseElement: container, container },
  );
  return within(container);
}

describe('sign-out confirmation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(saveCachedNotebook).mockResolvedValue('saved');
    localStorage.setItem(NOTEBOOK_LIST_STORAGE_KEY, JSON.stringify({
      userId: 'owner',
      list: { children: [{ ref: 'Trvl000001', text: 'Travel notes', operations: [] }] },
    }));
  });

  afterEach(() => {
    clearUnsyncedLocalChanges();
    localStorage.removeItem(NOTEBOOK_LIST_STORAGE_KEY);
    vi.unstubAllGlobals();
  });

  it('signs out at once when nothing on this device is at risk', async () => {
    const ui = renderPage();
    fireEvent.click(await ui.findByRole('button', { name: 'Sign out' }));

    await waitFor(() => expect(logoutCurrentUser).toHaveBeenCalledTimes(1));
    expect(saveCachedNotebook).not.toHaveBeenCalled();
  });

  it('saves a notebook no open tab is editing, then offers a plain sign-out', async () => {
    markDocumentUnsynced('owner', TRAVEL);

    const ui = renderPage();

    await waitFor(() => expect(saveCachedNotebook).toHaveBeenCalledWith('owner', TRAVEL, expect.any(AbortSignal)));
    await waitFor(() => expect(ui.queryByRole('status')).toBeNull());
    expect(ui.getByRole('button', { name: 'Sign out' })).toBeEnabled();
  });

  it('names a notebook whose save the server refuses and signs out only to discard it', async () => {
    recordSaveRefusal('owner', TRAVEL, 'TOO_LARGE');
    vi.mocked(saveCachedNotebook).mockResolvedValue({ refused: 'TOO_LARGE' });

    const ui = renderPage();

    const status = await ui.findByRole('status');
    await waitFor(() => expect(status).toHaveTextContent('Travel notes · Not saved · too large for its file'));
    expect(within(status).getByRole('link', { name: 'Travel notes' })).toHaveAttribute('href', '/n/Trvl000001');
    expect(ui.queryByRole('button', { name: 'Sign out' })).toBeNull();
    fireEvent.click(ui.getByRole('button', { name: 'Discard changes and sign out' }));

    await waitFor(() => expect(logoutCurrentUser).toHaveBeenCalledTimes(1));
  });

  it('waits for a connection, then saves when the device comes back online', async () => {
    vi.stubGlobal('navigator', { ...navigator, onLine: false });
    markDocumentUnsynced('owner', TRAVEL);

    const ui = renderPage();

    await waitFor(() => expect(ui.getByRole('status')).toHaveTextContent('Not saved · this device is offline'));
    expect(saveCachedNotebook).not.toHaveBeenCalled();

    vi.stubGlobal('navigator', { ...navigator, onLine: true });
    act(() => { globalThis.dispatchEvent(new Event('online')); });

    await waitFor(() => expect(ui.queryByRole('status')).toBeNull());
    expect(saveCachedNotebook).toHaveBeenCalledTimes(1);
  });

  it('leaves a notebook another open tab is editing to that tab', async () => {
    localStorage.setItem(`remdo-unsynced:owner:${encodeURIComponent(TRAVEL)}:other-tab`, '1');

    const ui = renderPage();

    await waitFor(() => expect(ui.getByRole('status')).toHaveTextContent('Not saved yet by another open tab'));
    expect(saveCachedNotebook).not.toHaveBeenCalled();
  });

  it('counts another account\'s unsaved work without naming it', async () => {
    recordSaveRefusal('previous', 'notebook:Prvt000001', 'TOO_LARGE');

    const ui = renderPage();

    const status = await ui.findByRole('status');
    expect(status).toHaveTextContent('Unsaved changes from another account on this device');
    expect(within(status).queryByRole('link')).toBeNull();
  });

  it('shows risk that appeared after the page did instead of signing out', async () => {
    const ui = renderPage();
    const signOut = await ui.findByRole('button', { name: 'Sign out' });
    await waitFor(() => expect(signOut).toBeEnabled());
    // Written as another tab would, so this tab hears of it only when it looks again.
    localStorage.setItem(`remdo-unsynced:owner:${encodeURIComponent(TRAVEL)}:other-tab`, '1');

    fireEvent.click(signOut);

    await ui.findByRole('button', { name: 'Discard changes and sign out' });
    expect(logoutCurrentUser).not.toHaveBeenCalled();
  });

  it('sends a peer tab to the signed-out location without repeating the wipe', async () => {
    const ui = renderPage(<LocationState />);
    act(() => {
      deliverPeerSignOut?.();
    });

    await waitFor(() => {
      expect(ui.getByText(JSON.stringify({ [LOGGED_OUT_STATE_KEY]: true }))).toBeInTheDocument();
    });
    expect(resetUserData).toHaveBeenCalledTimes(1);
    expect(forgetAuthenticatedSession).toHaveBeenCalledTimes(1);
    expect(logoutCurrentUser).not.toHaveBeenCalled();
  });
});
