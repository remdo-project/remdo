import { useState } from 'react';
import { Navigate, useLoaderData, useLocation } from 'react-router-dom';
import type { SessionGateState } from '#client/app/session/client';
import { createPostAuthNextSearch, createSignInPath } from '#client/app/session/post-auth-path';
import { readLinkKey } from '#document-routes';
import type { ParsedDocumentRef } from '#document-routes';
import { LinkNotebookRoute } from '#client/app/notebook/LinkNotebookRoute';
import NoteRoute from '#client/app/notebook/NoteRoute';
import { useAccountNotebook } from '#client/app/notebook/notebooks/use-notebooks';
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
  const { notebook, gone, unreadable } = useAccountNotebook(docId);
  // Later rereads keep the decision that the account lacks the notebook rather than remounting the view.
  const [goneFor, setGoneFor] = useState<string | null>(null);
  if (gone && goneFor !== docId) setGoneFor(docId);
  // The link opens the notebook whether or not the account's list can be read.
  const viaLink = linkKey !== null && !notebook && (goneFor === docId || unreadable);
  return viaLink ? <LinkNotebookRoute key={`${docId}#${linkKey}`} linkKey={linkKey} /> : <NoteRoute />;
}
