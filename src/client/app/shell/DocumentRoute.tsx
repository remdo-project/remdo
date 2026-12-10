import { useEffect } from 'react';
import { Navigate, useLoaderData, useLocation } from 'react-router-dom';
import type { SessionGateState } from '#client/app/session/client';
import { createPostAuthNextSearch } from '#client/app/session/post-auth-path';
import { createLinkFragment, readLinkKey } from '#document-routes';
import { LinkNotebookRoute } from '#client/app/notebook/LinkNotebookRoute';
import { forgetKeptLinkKey, keptLinkKey, linkSignIn } from './link-key-sign-in';
import NoteRoute from '#client/app/notebook/NoteRoute';
import AuthenticatedRoute from './AuthenticatedRoute';

/** Opens `/n/<id>` for the signed-in account, or for anyone its link's key in the fragment admits. */
export default function DocumentRoute() {
  const { sessionState, docId, canonicalPath } = useLoaderData<{ sessionState: SessionGateState; docId?: string; canonicalPath?: string }>();
  const location = useLocation();
  const linkKey = readLinkKey(location.hash);
  // Returning to the link without signing in leaves the kept key unrestored; it must not outlive that.
  useEffect(() => {
    if (linkKey !== null && docId) forgetKeptLinkKey(docId);
  }, [docId, linkKey]);
  if (canonicalPath && location.pathname !== canonicalPath) {
    return <Navigate replace to={{ ...location, pathname: canonicalPath }} />;
  }
  if (linkKey === null && docId) {
    const kept = keptLinkKey(docId);
    if (kept !== null) return <RestoreLinkKey docId={docId} linkKey={kept} />;
  }
  if (sessionState.status === 'unauthenticated') {
    return linkKey
      ? <LinkNotebookRoute key={`${docId}#${linkKey}`} linkKey={linkKey} signIn={linkSignIn(location)!} />
      : <Navigate replace to={`/${createPostAuthNextSearch(location)}`} />;
  }
  return (
    <AuthenticatedRoute>
      <NoteRoute key={docId} linkKey={linkKey} />
    </AuthenticatedRoute>
  );
}

function RestoreLinkKey({ docId, linkKey }: { docId: string; linkKey: string }) {
  const location = useLocation();
  useEffect(() => { forgetKeptLinkKey(docId); }, [docId]);
  return <Navigate replace to={{ ...location, hash: createLinkFragment(linkKey) }} />;
}
