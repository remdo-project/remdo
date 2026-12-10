import { render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import DocumentRoute from './DocumentRoute';
import { keptLinkKey, linkSignIn } from './link-key-sign-in';

vi.mock('#client/app/notebook/LinkNotebookRoute', () => ({
  LinkNotebookRoute: ({ linkKey }: { linkKey: string }) => <p>Viewing with {linkKey}</p>,
}));

afterEach(() => {
  sessionStorage.clear();
});

it('drops a key kept for a sign-in the visitor returned from unfinished', async () => {
  linkSignIn({ pathname: '/n/routeDoc', search: '', hash: '#key=kept' })!.keep(new MouseEvent('click'));
  const router = createMemoryRouter([{
    path: '/n/:docRef',
    loader: () => ({ sessionState: { status: 'unauthenticated' }, docId: 'routeDoc', noteId: null, canonicalPath: '/n/routeDoc' }),
    element: <DocumentRoute />,
    hydrateFallbackElement: <div />,
  }], { initialEntries: ['/n/routeDoc#key=kept'] });

  render(<RouterProvider router={router} />);

  expect(await screen.findByText('Viewing with kept')).toBeInTheDocument();
  await waitFor(() => expect(keptLinkKey('routeDoc')).toBeNull());
});
