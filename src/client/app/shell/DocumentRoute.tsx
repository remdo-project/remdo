import { Navigate, useLoaderData, useLocation } from 'react-router-dom';
import type { SessionGateState } from '#client/app/session/client';
import { createPostAuthNextSearch, createSignInPath } from '#client/app/session/post-auth-path';
import { readLinkKey } from '#document-routes';
import type { ParsedDocumentRef } from '#document-routes';
import { LinkNotebookRoute } from '#client/app/notebook/LinkNotebookRoute';
import NoteRoute from '#client/app/notebook/NoteRoute';
import { useNotebooks } from '#client/app/notebook/notebooks/use-notebooks';
import AuthenticatedRoute from './AuthenticatedRoute';

/** Opens `/n/<id>` for the signed-in account, or for anyone its link's key in the fragment admits. */
export default function DocumentRoute() {
  const { sessionState } = useLoaderData<{ sessionState: SessionGateState }>();
  const location = useLocation();
  const linkKey = readLinkKey(location.hash);
  if (sessionState.status === 'unauthenticated') {
    return linkKey
      ? <LinkNotebookRoute linkKey={linkKey} signInPath={createSignInPath('')} />
      : <Navigate replace to={`/${createPostAuthNextSearch(location)}`} />;
  }
  return (
    <AuthenticatedRoute>
      <AccountDocument linkKey={linkKey} />
    </AuthenticatedRoute>
  );
}

/** The account's notebook, or the link's when the account has no notebook with that ID. */
function AccountDocument({ linkKey }: { linkKey: string | null }) {
  const { docId } = useLoaderData<ParsedDocumentRef>();
  const { notebooks, listed } = useNotebooks();
  const viaLink = linkKey !== null && listed && !notebooks.some((entry) => entry.getId() === docId);
  return viaLink ? <LinkNotebookRoute linkKey={linkKey} /> : <NoteRoute />;
}
