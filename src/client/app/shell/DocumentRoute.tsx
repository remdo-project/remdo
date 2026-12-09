import { Navigate, useLoaderData, useLocation } from 'react-router-dom';
import type { SessionGateState } from '#client/app/session/client';
import { createSignInPath } from '#client/app/session/post-auth-path';
import { readLinkKey } from '#document-routes';
import { LinkNotebookRoute } from '#client/app/notebook/LinkNotebookRoute';
import NoteRoute from '#client/app/notebook/NoteRoute';
import AuthenticatedRoute from './AuthenticatedRoute';

/** Opens `/n/<id>` for the signed-in account, or for anyone its link's key in the fragment admits. */
export default function DocumentRoute() {
  const { sessionState } = useLoaderData<{ sessionState: SessionGateState }>();
  const location = useLocation();
  const linkKey = readLinkKey(location.hash);
  if (sessionState.status === 'unauthenticated') {
    return linkKey
      ? <LinkNotebookRoute linkKey={linkKey} signInPath={createSignInPath('')} />
      : <Navigate replace to={`/?${new URLSearchParams({ next: `${location.pathname}${location.search}` })}`} />;
  }
  return (
    <AuthenticatedRoute>
      <NoteRoute linkKey={linkKey} />
    </AuthenticatedRoute>
  );
}
