import type { ReactNode } from 'react';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearUnsyncedLocalChanges, markDocumentUnsynced, recordSaveRefusal } from '#collaboration/unsynced-local-changes';
import { resetUserData } from '#client/app/user-data/user-data';
import { forgetAuthenticatedSession } from './client';
import { LOGGED_OUT_STATE_KEY, LogoutProvider, useLogout } from './useLogout';
import { logoutCurrentUser } from './logout';
import UnsyncedLogoutDialog from '#client/ui/UnsyncedLogoutDialog';
import { TestMantineProvider } from '#tests';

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

function LogoutHarness() {
  const logout = useLogout();
  return (
    <>
      <button onClick={logout.requestLogout} type="button">Logout</button>
      <UnsyncedLogoutDialog
        onCancel={logout.cancelLogout}
        onConfirm={logout.confirmLogout}
        loss={logout.pendingLoss}
      />
    </>
  );
}

function SecondLogoutCaller() {
  const logout = useLogout();
  return <button onClick={logout.requestLogout} type="button">Logout elsewhere</button>;
}

function LocationState() {
  const location = useLocation();
  return <output>{JSON.stringify(location.state)}</output>;
}

function renderHarness(extra?: ReactNode) {
  // The shared jsdom document already hosts a mounted editor, so queries are
  // scoped to this render's own container rather than the whole body.
  const container = document.createElement('div');
  document.body.append(container);
  const view = render(
    <TestMantineProvider>
      <MemoryRouter>
        <LogoutProvider userId="owner">
          <LogoutHarness />
          {extra}
        </LogoutProvider>
      </MemoryRouter>
    </TestMantineProvider>,
    { baseElement: container, container }
  );
  // Mantine portals the modal outside this render's container.
  const dialog = () => document.body.querySelector('[role="dialog"]');
  return { ...view, ui: within(container), dialog };
}

describe('logout with unsynced local edits', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(clearUnsyncedLocalChanges);

  it('signs out without asking when there are no edits at risk', () => {
    const { dialog, ui } = renderHarness();
    fireEvent.click(ui.getByRole('button', { name: 'Logout' }));

    expect(dialog()).toBeNull();
    expect(logoutCurrentUser).toHaveBeenCalledTimes(1);
  });

  it('states what is lost before discarding it', () => {
    markDocumentUnsynced('notebook:edited');

    const { dialog, ui } = renderHarness();
    fireEvent.click(ui.getByRole('button', { name: 'Logout' }));

    expect(dialog()).toHaveTextContent(/have not reached the server/iu);
    expect(dialog()).toHaveTextContent(/cannot be recovered/iu);
    expect(logoutCurrentUser).not.toHaveBeenCalled();
  });

  it('dismisses the warning when another tab recovers the last refused save', () => {
    recordSaveRefusal('owner', 'notebook:travel', 'TOO_LARGE');
    const { dialog, ui } = renderHarness();
    fireEvent.click(ui.getByRole('button', { name: 'Logout' }));
    expect(dialog()).toHaveTextContent('The server could not save notebook changes');

    recordSaveRefusal('owner', 'notebook:travel', null);
    act(() => { window.dispatchEvent(new StorageEvent('storage')); });

    expect(dialog()).toBeNull();
    expect(logoutCurrentUser).not.toHaveBeenCalled();
  });

  it('warns about cached edits from a previous account without naming its notebook', () => {
    recordSaveRefusal('previous', 'notebook:private', 'TOO_LARGE');
    const { dialog, ui } = renderHarness();
    fireEvent.click(ui.getByRole('button', { name: 'Logout' }));

    expect(dialog()).toHaveTextContent('The server could not save notebook changes');
    expect(dialog()?.querySelector('a')).toBeNull();
  });

  it('keeps the session when the warning is declined', () => {
    markDocumentUnsynced('notebook:edited');

    const { dialog, ui } = renderHarness();
    fireEvent.click(ui.getByRole('button', { name: 'Logout' }));
    fireEvent.click(within(document.body).getByRole('button', { name: 'Cancel' }));

    expect(logoutCurrentUser).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it('confirms once for every caller sharing the app frame', () => {
    markDocumentUnsynced('notebook:edited');
    const container = document.createElement('div');
    document.body.append(container);
    // A second caller in the same frame must reach the same controller rather
    // than set state nothing shows.
    render(
      <TestMantineProvider>
        <MemoryRouter>
          <LogoutProvider userId="owner">
            <LogoutHarness />
            <SecondLogoutCaller />
          </LogoutProvider>
        </MemoryRouter>
      </TestMantineProvider>,
      { baseElement: container, container }
    );

    fireEvent.click(within(container).getByRole('button', { name: 'Logout elsewhere' }));

    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    expect(logoutCurrentUser).not.toHaveBeenCalled();
  });

  it('signs out once the loss is accepted', () => {
    markDocumentUnsynced('notebook:edited');

    const { ui } = renderHarness();
    fireEvent.click(ui.getByRole('button', { name: 'Logout' }));
    fireEvent.click(within(document.body).getByRole('button', { name: 'Sign out and discard' }));

    expect(logoutCurrentUser).toHaveBeenCalledTimes(1);
  });

  it('sends a peer tab to the signed-out location without repeating the wipe', async () => {
    const { ui } = renderHarness(<LocationState />);
    act(() => {
      deliverPeerSignOut?.();
    });

    await waitFor(() => {
      expect(ui.getByRole('status')).toHaveTextContent(
        JSON.stringify({ [LOGGED_OUT_STATE_KEY]: true }),
      );
    });
    expect(resetUserData).toHaveBeenCalledTimes(1);
    expect(forgetAuthenticatedSession).toHaveBeenCalledTimes(1);
    expect(logoutCurrentUser).not.toHaveBeenCalled();
  });
});
