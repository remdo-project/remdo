import { useState } from 'react';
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
  const { sessionState, docId, canonicalPath } = useLoaderData<{ sessionState: SessionGateState; docId?: string; canonicalPath?: string }>();
  const location = useLocation();
  const linkKey = readLinkKey(location.hash);
  if (canonicalPath && location.pathname !== canonicalPath) {
    return <Navigate replace to={{ ...location, pathname: canonicalPath }} />;
  }
  if (sessionState.status === 'unauthenticated') {
    return linkKey
      ? <LinkNotebookRoute key={`${docId}#${linkKey}`} linkKey={linkKey} signInPath={createSignInPath(createPostAuthNextSearch(location))} />
      : <Navigate replace to={`/${createPostAuthNextSearch(location)}`} />;
  }
  return (
    <AuthenticatedRoute>
      <AccountDocument linkKey={linkKey} />
    </AuthenticatedRoute>
  );
}

function AccountDocument({ linkKey }: { linkKey: string | null }) {
  const { docId } = useLoaderData<ParsedDocumentRef>();
  const { notebooks, listed, refreshing, listUnavailable } = useNotebooks();
  const absent = listed && !notebooks.some((entry) => entry.getId() === docId);
  // A cached list may predate the notebook, so only a read since opening decides that the account
  // lacks it; later rereads keep that decision rather than remounting the view each time.
  const [absentFor, setAbsentFor] = useState<string | null>(null);
  if (absent && !refreshing && absentFor !== docId) setAbsentFor(docId);
  // The link opens the notebook whether or not the account's list can be read.
  const viaLink = linkKey !== null && ((absent && absentFor === docId) || (listUnavailable && !listed));
  return viaLink ? <LinkNotebookRoute key={`${docId}#${linkKey}`} linkKey={linkKey} /> : <NoteRoute />;
}
