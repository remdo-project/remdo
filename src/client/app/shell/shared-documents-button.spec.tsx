import { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { NOTES_QUERY_KEY } from '#client/app/user-data/stored-user-data';
import { serveNotebooks, TestAccountProvider, TestMantineProvider } from '#tests';
import type { TestNotebook } from '#tests';
import { SharedDocumentsButton } from './SharedDocumentsButton';

const OLGA = { userId: 'olga', email: 'olga@example.test', name: 'Olga' };
const BOB = { notebookId: 'mineShared', memberUserId: 'bob', email: 'bob@example.test', name: 'Bob', role: 'edit' as const };
let client: QueryClient;
let host: HTMLElement;

function Destination() {
  const location = useLocation();
  return <p data-testid="destination">{`${location.pathname} ${JSON.stringify(location.state)}`}</p>;
}

function renderButton() {
  return render(
    <TestAccountProvider client={client}>
      <TestMantineProvider>
        <MemoryRouter initialEntries={['/elsewhere']}>
          <SharedDocumentsButton host={host} />
          <Destination />
        </MemoryRouter>
      </TestMantineProvider>
    </TestAccountProvider>,
  );
}

async function openPanel() {
  fireEvent.click(await screen.findByRole('button', { name: 'Shared with you' }));
  return screen.findByRole('dialog', { name: 'Shared with you' });
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  host = document.createElement('span');
  document.body.append(host);
});

afterEach(() => {
  host.remove();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('shared with you bell', () => {
  it('lists only notebooks owned by others and opens one at its URL', async () => {
    serveNotebooks([
      { id: 'mine', text: 'Private plan', sharedBy: null, members: [] },
      { id: 'mineShared', text: 'My shared plan', sharedBy: null, members: [BOB] },
      { id: 'received', text: 'Team notes', sharedBy: OLGA, role: 'view', members: [] },
    ]);
    renderButton();

    const panel = await openPanel();
    const link = await within(panel).findByRole('link', { name: /Team notes/u });
    expect(link).toHaveTextContent('Can view');
    expect(within(panel).queryByText('Private plan')).toBeNull();
    expect(within(panel).queryByText('My shared plan')).toBeNull();
    fireEvent.click(link);

    await waitFor(() => expect(screen.getByTestId('destination')).toHaveTextContent('/n/received null'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('shows an empty list only after loading', async () => {
    serveNotebooks([{ id: 'mine', text: 'Private plan', sharedBy: null, members: [] }]);
    renderButton();
    await screen.findByRole('button', { name: 'Shared with you' });
    expect(globalThis.fetch).not.toHaveBeenCalled();

    const panel = await openPanel();

    expect(within(panel).getByText('Loading notebooks…')).toBeInTheDocument();
    expect(await within(panel).findByText('Nothing shared with you yet.')).toBeInTheDocument();
  });

  it('reports an unavailable listing, keeps cached entries, and retries on request', async () => {
    const notebooks: TestNotebook[] = [{ id: 'received', text: 'Cached shared notes', sharedBy: OLGA, members: [] }];
    serveNotebooks(notebooks);
    renderButton();
    const panel = await openPanel();
    await within(panel).findByRole('link', { name: /Cached shared notes/u });
    const failing = vi.fn(async () => new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', failing);

    await act(() => client.invalidateQueries({ queryKey: NOTES_QUERY_KEY }));

    expect(await within(panel).findByRole('status')).toHaveTextContent('Couldn’t refresh shared notebooks');
    expect(within(panel).getByRole('link', { name: /Cached shared notes/u })).toBeInTheDocument();
    expect(within(panel).queryByText('Nothing shared with you yet.')).toBeNull();
    failing.mockClear();
    fireEvent.click(within(panel).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(failing).toHaveBeenCalled());
  });
});
