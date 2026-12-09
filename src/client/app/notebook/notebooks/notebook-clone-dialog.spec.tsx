import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TestMantineProvider, testNotebookEntry } from '#tests';
import { cloneFolder } from './clone-command';
import { NotebookCloneDialog } from './NotebookCloneDialog';

afterEach(() => {
  vi.unstubAllGlobals();
});

function serveTokens(created: () => Response | Promise<Response>, listed: unknown[] = []) {
  const fetch = vi.fn(async (request: Request) => {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/config') return Response.json({ csrfCookieName: 'csrftoken' });
    if (pathname === '/api/notebooks/w1/tokens') return Response.json(listed);
    if (pathname === '/api/tokens' && request.method === 'POST') return created();
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

function renderDialog() {
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TestMantineProvider>
        <NotebookCloneDialog note={testNotebookEntry('w1', 'Project Roadmap', 'private')} onClose={onClose} />
      </TestMantineProvider>
    </QueryClientProvider>,
  );
  return { onClose };
}

describe('notebook clone dialog', () => {
  it('names the notebook and gives a clone command that a plain pull keeps current', () => {
    renderDialog();

    expect(screen.getByRole('dialog', { name: 'Clone “Project Roadmap” with Git' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Clone command' })).toHaveValue(
      `git clone ${location.origin}/git/w1/project-roadmap.git`,
    );
    expect(screen.getByText(/in that folder for the latest edits/u)).toBeInTheDocument();
    expect(screen.getByText(/Read-only for now/u)).toBeInTheDocument();
  });

  it('keeps the folder name safe to paste into a shell', () => {
    expect(cloneFolder('Café $(rm -rf ~); `x` "Notes"')).toBe('cafe-rm-rf-x-notes');
    expect(cloneFolder('日本語')).toBe('notebook');
  });

  it('keeps the folder name creatable on Windows', () => {
    expect(cloneFolder('Con')).toBe('con-notebook');
    expect(cloneFolder('COM1')).toBe('com1-notebook');
    expect(cloneFolder('Console')).toBe('console');
  });

  it('creates a token in place and shows it once', async () => {
    const fetch = serveTokens(() => Response.json({ token: 'remdo_pat_new' }, { status: 201 }));
    renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Create access token' }));

    expect(await screen.findByRole('textbox', { name: 'Your new access token' })).toHaveValue('remdo_pat_new');
    expect(screen.getByText(/won't show it again/u)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create access token' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Manage apps and tokens' })).toHaveAttribute('href', '/accounts/apps-and-tokens/');
    expect(fetch.mock.calls.filter(([request]) => new URL(request.url).pathname === '/api/tokens')).toHaveLength(1);
    await vi.waitFor(() => {
      expect(fetch.mock.calls.filter(([request]) => new URL(request.url).pathname === '/api/notebooks/w1/tokens')).toHaveLength(2);
    });
  });

  it('lists the tokens that can view the notebook, with the page link under the list', async () => {
    serveTokens(() => new Response(null, { status: 500 }), [
      { id: 1, name: 'Laptop', notebookId: null, lastUsedAt: null },
      { id: 2, name: 'Backup cron', notebookId: 'w1', lastUsedAt: '2026-12-08T12:00:00Z' },
    ]);
    renderDialog();

    const list = await screen.findByRole('list');
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('LaptopAll notebooks · Never used');
    expect(rows[1]).toHaveTextContent(/^Backup cronOnly this notebook · Last used /u);
    const link = screen.getByRole('link', { name: 'Manage apps and tokens' });
    expect(list.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(/If Git on this computer saved one of them/u)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create access token' })).toBeInTheDocument();
  });

  it('links to the page without a list when no token can view the notebook', async () => {
    const fetch = serveTokens(() => new Response(null, { status: 500 }));
    renderDialog();

    await vi.waitFor(() => {
      expect(fetch.mock.calls.some(([request]) => new URL(request.url).pathname === '/api/notebooks/w1/tokens')).toBe(true);
    });
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.queryByText(/If Git on this computer saved one of them/u)).toBeNull();
    expect(screen.getByRole('link', { name: 'Manage apps and tokens' })).toBeInTheDocument();
  });

  it('stays open while a token is being created, so it is never lost unseen', async () => {
    let respond!: (response: Response) => void;
    serveTokens(() => new Promise<Response>((resolve) => { respond = resolve; }));
    const { onClose } = renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Create access token' }));

    await vi.waitFor(() => { expect(respond).toBeDefined(); });
    for (const close of screen.getAllByRole('button', { name: 'Close' })) {
      expect(close).toBeDisabled();
      fireEvent.click(close);
    }
    expect(onClose).not.toHaveBeenCalled();
    respond(Response.json({ token: 'remdo_pat_new' }, { status: 201 }));
    expect(await screen.findByRole('textbox', { name: 'Your new access token' })).toHaveValue('remdo_pat_new');
  });

  it('points to the Apps and tokens page when the user holds the most tokens allowed', async () => {
    serveTokens(() => new Response(null, { status: 409 }));
    renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Create access token' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('You already have the most access tokens allowed.');
    expect(screen.getByRole('link', { name: 'Revoke one on the Apps and tokens page.' })).toHaveAttribute('href', '/accounts/apps-and-tokens/');
  });

  it('closes from its Close button', () => {
    const { onClose } = renderDialog();

    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);

    expect(onClose).toHaveBeenCalled();
  });
});
