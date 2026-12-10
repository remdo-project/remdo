import { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTES_QUERY_KEY } from '#client/app/user-data/stored-user-data';
import type { MemberRole, NotebookMember } from './use-notebooks';
import { serveNotebooks, TestAccountProvider, TestMantineProvider } from '#tests';
import type { TestNotebook } from '#tests';
import { NotebookShareDialog } from './NotebookShareDialog';

const BOB: NotebookMember = { notebookId: 'w1', memberUserId: 'bob', email: 'bob@example.test', name: 'Bob', role: 'edit' };
let client: QueryClient;
let listed: TestNotebook[];

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  listed = [{ id: 'w1', text: 'Project Roadmap', sharedBy: null, members: [] }];
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

function rejected(message: string) {
  return async () => Response.json({ email: [message] }, { status: 400 });
}

async function renderDialog(share: (notebookId: string, email: string, role: MemberRole) => Promise<Response> = async () => Response.json(BOB)) {
  const { server, added, fetch } = serveNotebooks(listed, share);
  const onClose = vi.fn();
  render(
    <TestAccountProvider client={client}>
      <TestMantineProvider>
        <NotebookShareDialog onClose={onClose} notebookId="w1" />
      </TestMantineProvider>
    </TestAccountProvider>,
  );
  await screen.findByRole('dialog', { name: /Project Roadmap/u });
  return { server, added, fetch, onClose };
}

/** A change made elsewhere, as the account's change notice rereads it. */
async function changeElsewhere(server: { notebooks: TestNotebook[] }, next: TestNotebook[]) {
  server.notebooks = next;
  await act(() => client.invalidateQueries({ queryKey: NOTES_QUERY_KEY }));
}

async function pickRole(label: string | RegExp, role: string) {
  fireEvent.click(screen.getByRole('button', { name: label }));
  fireEvent.click(await screen.findByRole('option', { name: role }));
}

const invite = (email: string) => {
  const field = screen.getByLabelText(/Add a person by email/u);
  fireEvent.change(field, { target: { value: email } });
  fireEvent.blur(field);
  fireEvent.click(screen.getByRole('button', { name: 'Add access' }));
};

describe('notebook share dialog', () => {
  it('names the notebook it acts on and states that only the owner has access', async () => {
    await renderDialog();
    expect(screen.getByRole('dialog', { name: /Project Roadmap/u })).toBeInTheDocument();
    expect(screen.getByText('Only you have access.')).toBeInTheDocument();
  });

  it('updates accessible format feedback while typing and keeps it when focus changes', async () => {
    const { added } = await renderDialog();
    const field = screen.getByRole('combobox', { name: 'Add a person by email' });
    fireEvent.change(field, { target: { value: 'bob@example.test' } });
    expect(field).toHaveAccessibleDescription(/Valid email format/u);
    fireEvent.blur(field);
    expect(field).toHaveAccessibleDescription(/Valid email format/u);
    expect(field).not.toHaveAttribute('aria-invalid', 'true');
    fireEvent.focus(field);
    expect(field).toHaveAccessibleDescription(/Valid email format/u);
    fireEvent.change(field, { target: { value: 'bob@' } });
    expect(screen.queryByText('Valid email format')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(added).not.toHaveBeenCalled();
  });

  it('explains a malformed address after blur and clears the error as soon as it is corrected', async () => {
    const { added } = await renderDialog();
    const field = screen.getByRole('combobox', { name: 'Add a person by email' });
    fireEvent.change(field, { target: { value: 'not-an-email' } });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.blur(field);
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid email address.');
    expect(screen.queryByText('Not added yet. Select Add access.')).toBeNull();
    expect(field).toHaveAccessibleDescription(/Enter a valid email address/u);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: 'bob@example.test' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(field).not.toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription(/Valid email format/u);
    expect(added).not.toHaveBeenCalled();
  });

  it('waits for a dotted domain before confirming the format, except for localhost', async () => {
    await renderDialog();
    const field = screen.getByRole('combobox', { name: 'Add a person by email' });
    fireEvent.change(field, { target: { value: 'sample@example' } });
    expect(screen.queryByText('Valid email format')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.blur(field);
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid email address.');
    fireEvent.change(field, { target: { value: 'sample@example.test' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(field).toHaveAccessibleDescription(/Valid email format/u);
    fireEvent.change(field, { target: { value: 'sample@localhost' } });
    expect(field).toHaveAccessibleDescription(/Valid email format/u);
  });

  it('leaves an empty field quiet until submission and focuses its inline required error', async () => {
    const { added } = await renderDialog();
    const field = screen.getByRole('combobox', { name: 'Add a person by email' });
    fireEvent.blur(field);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('Valid email format')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add access' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter an email address.');
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: 'b' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(added).not.toHaveBeenCalled();
  });

  it('shows the owner and an added member, confirms the exact address and clears the field', async () => {
    await renderDialog();
    expect(screen.getByText('You')).toBeInTheDocument();
    expect(screen.getByText('Owner')).toBeInTheDocument();

    invite('  bob@example.test  ');

    expect(await screen.findByRole('status')).toHaveTextContent('bob@example.test has access. They can edit this notebook. No email was sent.');
    expect(screen.getByText('Bob')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Access for Bob/u })).toHaveTextContent('Can edit');
    expect(screen.queryByText('Only you have access.')).toBeNull();
    expect(screen.getByLabelText(/Add a person by email/u)).toHaveValue('');
    expect(screen.queryByText('Not added yet. Select Add access.')).toBeNull();
  });

  it('adds a member with the role chosen beside the address', async () => {
    const { added } = await renderDialog(async (_notebookId, _email, role) => Response.json({ ...BOB, role }));

    await pickRole(/Access to give/u, 'Can view');
    invite('bob@example.test');

    expect(await screen.findByRole('status')).toHaveTextContent('bob@example.test has access. They can view this notebook. No email was sent.');
    expect(added).toHaveBeenCalledWith('w1', 'bob@example.test', 'view');
    expect(screen.getByRole('button', { name: /Access for Bob/u })).toHaveTextContent('Can view');

    await pickRole(/Access for Bob/u, 'Can edit');

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('bob@example.test can edit this notebook.'));
  });

  it('changes a member\'s role from their row', async () => {
    listed[0]!.members = [BOB];
    const { added } = await renderDialog(async (_notebookId, _email, role) => Response.json({ ...BOB, role }));

    await pickRole(/Access for Bob/u, 'Can view');

    expect(await screen.findByRole('status')).toHaveTextContent('bob@example.test can view this notebook.');
    expect(added).toHaveBeenCalledWith('w1', 'bob@example.test', 'view');
    expect(screen.getByRole('button', { name: /Access for Bob/u })).toHaveTextContent('Can view');
  });

  it('removes a member from their row', async () => {
    listed[0]!.members = [BOB];
    await renderDialog();

    await pickRole(/Access for Bob/u, 'Remove access');

    expect(await screen.findByRole('status')).toHaveTextContent('bob@example.test no longer has access.');
    expect(screen.getByLabelText(/Add a person by email/u)).toHaveFocus();
    expect(screen.queryByRole('button', { name: /Access for Bob/u })).not.toBeInTheDocument();
    expect(screen.getByText('Only you have access.')).toBeInTheDocument();
  });

  it('removes no member from their closed role select by keyboard', async () => {
    listed[0]!.members = [BOB];
    const { fetch } = await renderDialog();

    fireEvent.keyDown(screen.getByRole('button', { name: /Access for Bob/u }), { key: 'ArrowRight' });
    await act(() => new Promise((resolve) => { setTimeout(resolve, 50); }));

    expect(fetch).not.toHaveBeenCalledWith(expect.objectContaining({ method: 'DELETE' }));
    expect(screen.queryByText(/no longer has access/u)).not.toBeInTheDocument();
  });

  it('confirms adding a listed member again', async () => {
    listed[0]!.members = [BOB];
    await renderDialog();

    invite('BOB@example.test');

    expect(await screen.findByRole('status')).toHaveTextContent('bob@example.test has access.');
  });

  it('shows a rename and a member added elsewhere while open', async () => {
    const { server } = await renderDialog();

    await changeElsewhere(server, [{ ...listed[0]!, text: 'Quarterly plan', members: [BOB] }]);

    expect(await screen.findByRole('dialog', { name: /Quarterly plan/u })).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();
  });

  it('keeps naming a notebook that leaves the list', async () => {
    const { server } = await renderDialog();

    await changeElsewhere(server, []);

    expect(screen.getByRole('dialog', { name: /Project Roadmap/u })).toBeInTheDocument();
    expect(await screen.findByText('This notebook is no longer available.')).toBeInTheDocument();
    expect(screen.queryByText('Only you have access.')).toBeNull();
  });

  it('keeps the owner role while only the sharing list has dropped the notebook', async () => {
    await renderDialog();
    const served = globalThis.fetch;
    const sharingRead = vi.fn();
    vi.stubGlobal('fetch', async (request: Request) => {
      if (new URL(request.url).pathname !== '/api/notebooks') return served(request);
      sharingRead();
      return Response.json([]);
    });

    await act(() => client.invalidateQueries({ queryKey: NOTES_QUERY_KEY }));

    await waitFor(() => expect(sharingRead).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Add access' })).toBeInTheDocument();
    expect(screen.queryByText(/Only its owner can add people/u)).toBeNull();
    expect(screen.queryByText('This notebook is no longer available.')).toBeNull();
  });

  it('reports adding a member to a notebook that left the list', async () => {
    const { server, added } = await renderDialog();
    await changeElsewhere(server, []);
    await screen.findByText('This notebook is no longer available.');

    invite('bob@example.test');

    expect(await screen.findByRole('alert')).toHaveTextContent('bob@example.test: This notebook is no longer available.');
    expect(added).not.toHaveBeenCalled();
  });

  it('reports a notebook the server no longer has', async () => {
    await renderDialog(async () => new Response(null, { status: 404 }));

    invite('bob@example.test');

    expect(await screen.findByRole('alert')).toHaveTextContent('bob@example.test: This notebook is no longer available.');
  });

  it('reports an unexpected failure in plain words', async () => {
    await renderDialog(async () => new Response(null, { status: 500 }));

    invite('bob@example.test');

    expect(await screen.findByRole('alert')).toHaveTextContent('bob@example.test: Could not add access. Try again.');
  });

  it('reports too many attempts', async () => {
    await renderDialog(async () => new Response(null, { status: 429 }));

    invite('bob@example.test');

    expect(await screen.findByRole('alert')).toHaveTextContent('bob@example.test: Too many attempts. Try again later.');
  });

  it('reports a rejected invite while retaining the address and members', async () => {
    const email = 'alice@example.test';
    const message = 'You already own this notebook.';
    listed[0]!.members = [BOB];
    await renderDialog(rejected(message));

    invite(email);

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.queryByText('Valid email format')).toBeNull();
    expect(screen.queryByText('Not added yet. Select Add access.')).toBeNull();
    expect(screen.getByLabelText(/Add a person by email/u)).toHaveValue(email);
    expect(screen.getByText('Bob')).toBeInTheDocument();
    expect(screen.getByText('bob@example.test')).toBeInTheDocument();
  });

  it('locks the invite while adding is in flight', async () => {
    let settle!: (response: Response) => void;
    await renderDialog(() => new Promise((resolve) => { settle = resolve; }));

    invite('bob@example.test');

    await waitFor(() => expect(screen.getByLabelText(/Add a person by email/u)).toBeDisabled());
    expect(screen.queryByText('Not added yet. Select Add access.')).toBeNull();
    settle(Response.json(BOB));
    await waitFor(() => expect(screen.getByLabelText(/Add a person by email/u)).toBeEnabled());
  });

  it('gives a member only their access summary', async () => {
    listed[0]!.sharedBy = { userId: 'olga', email: 'olga@example.test', name: 'Olga' };
    await renderDialog();

    expect(screen.getByText('Your access')).toBeInTheDocument();
    expect(screen.getByText(/You can edit and rename this notebook. Only its owner can add people/u)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add access' })).toBeNull();
  });

  it('tells a member who can view that they can view the notebook', async () => {
    listed[0]!.sharedBy = { userId: 'olga', email: 'olga@example.test', name: 'Olga' };
    listed[0]!.role = 'view';
    await renderDialog();

    expect(await screen.findByText(/You can view this notebook. Only its owner can add people/u)).toBeInTheDocument();
  });

  it('offers to turn the link on for an address no account uses', async () => {
    await renderDialog(async () => Response.json({ email: ['No account uses this address.'], noAccount: true }, { status: 400 }));

    invite('friend@example.test');

    expect(await screen.findByText(/No account uses this address\. Turn on the link below to send it to them\./u)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offers to email the link to an address no account uses while the link can view', async () => {
    listed[0]!.link = { role: 'view', key: 'secret' };
    await renderDialog(async () => Response.json({ email: ['No account uses this address.'], noAccount: true }, { status: 400 }));

    invite('friend@example.test');

    const mail = await screen.findByRole('link', { name: 'Email them the link ↗' });
    const url = `${location.origin}/n/w1#key=secret`;
    expect(mail).toHaveAttribute('href', `mailto:friend@example.test?subject=Project%20Roadmap&body=${encodeURIComponent(url)}`);
  });

  it('turns the link on, shows it and states who it lets in', async () => {
    await renderDialog();
    expect(screen.getByText('Only the people above can open this notebook.')).toBeInTheDocument();

    await pickRole(/Access for anyone with the link/u, 'Can view');

    expect(await screen.findByRole('textbox', { name: 'Link to this notebook' })).toHaveValue(`${location.origin}/n/w1#key=key-1`);
    expect(screen.getByText('Anyone with the link can view this notebook.')).toBeInTheDocument();
    expect(screen.queryByText('Only you have access.')).toBeNull();
  });

  it('resets the link to a new key and turns it off', async () => {
    listed[0]!.link = { role: 'view', key: 'old' };
    await renderDialog();
    expect(screen.getByRole('textbox', { name: 'Link to this notebook' })).toHaveValue(`${location.origin}/n/w1#key=old`);

    fireEvent.click(screen.getByRole('button', { name: 'Reset link' }));

    expect(await screen.findByText('The link was reset. The old one no longer opens this notebook.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Link to this notebook' })).toHaveValue(`${location.origin}/n/w1#key=key-1`);

    await pickRole(/Access for anyone with the link/u, 'No access');

    expect(await screen.findByText('The link no longer opens this notebook.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Link to this notebook' })).toBeNull();
  });

  it('reports a reset that a change made elsewhere refused, showing the link as it stands', async () => {
    listed[0]!.link = { role: 'view', key: 'old' };
    await renderDialog();
    listed[0]!.link = { role: 'none', key: null };
    const served = globalThis.fetch;
    vi.stubGlobal('fetch', async (request: Request) => (request.method === 'POST' && request.url.endsWith('/link')
      ? Response.json(['The link has No access.'], { status: 400 })
      : served(request)));

    fireEvent.click(screen.getByRole('button', { name: 'Reset link' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('The link has No access.');
    expect(screen.queryByRole('textbox', { name: 'Link to this notebook' })).toBeNull();
  });

  it('copies the link', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    listed[0]!.link = { role: 'view', key: 'secret' };
    await renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));

    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(`${location.origin}/n/w1#key=secret`);
  });

  it('shows a member no link to change', async () => {
    listed[0]!.sharedBy = { userId: 'olga', email: 'olga@example.test', name: 'Olga' };
    await renderDialog();

    expect(screen.queryByRole('heading', { name: 'Link' })).toBeNull();
  });

  it('shows that apps can edit every notebook and links to Apps and tokens', async () => {
    await renderDialog();
    expect(await screen.findByText('Can edit · all notebooks')).toBeInTheDocument();
    expect(screen.getByText('None connected yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Apps and tokens' })).toHaveAttribute('href', '/accounts/apps-and-tokens/');
  });

  it('sets what limited apps can do in this notebook', async () => {
    const { server, fetch } = await renderDialog();
    server.apps = { allNotebooks: false, role: 'none', roles: ['none', 'view', 'edit'], apps: ['Claude'] };
    await act(() => client.invalidateQueries({ queryKey: ['notebook-apps', 'w1'] }));

    await screen.findByRole('button', { name: /Access for your apps/u });
    await pickRole(/Access for your apps/u, 'Can edit');

    expect(await screen.findByRole('status')).toHaveTextContent('Your apps can edit this notebook.');
    expect(screen.getByText('Claude')).toBeInTheDocument();
    const posted = fetch.mock.calls.map(([request]) => request).find((request) => request.method === 'POST' && request.url.endsWith('/apps'));
    expect(posted).toBeDefined();
  });

  it('closes without adding an unsubmitted address', async () => {
    const { added, onClose } = await renderDialog();
    expect(screen.queryByText('Not added yet. Select Add access.')).toBeNull();
    fireEvent.change(screen.getByLabelText(/Add a person by email/u), { target: { value: 'bob@example.test' } });
    expect(screen.getByText('Not added yet. Select Add access.')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Close'));
    expect(added).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
