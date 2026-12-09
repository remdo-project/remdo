import { useEffect, useState } from 'react';
import { Navigate, useLoaderData, useLocation, useNavigate } from 'react-router-dom';
import type { SessionGateState } from '#client/app/session/client';
import { createPostAuthNextSearch, createSignInPath } from '#client/app/session/post-auth-path';
import { createLinkFragment, readLinkKey } from '#document-routes';
import type { ParsedDocumentRef } from '#document-routes';
import { LinkNotebookRoute } from '#client/app/notebook/LinkNotebookRoute';
import { forgetKeptLinkKey, keptLinkKey } from '#client/app/notebook/link-key-sign-in';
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
  const kept = linkKey === null && docId ? keptLinkKey(docId) : null;
  if (kept !== null) return <RestoreLinkKey docId={docId!} linkKey={kept} />;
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

function RestoreLinkKey({ docId, linkKey }: { docId: string; linkKey: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    forgetKeptLinkKey(docId);
    void navigate({ ...location, hash: createLinkFragment(linkKey) }, { replace: true });
  }, [docId, linkKey, location, navigate]);
  return null;
}

function AccountDocument({ linkKey }: { linkKey: string | null }) {
  const { docId } = useLoaderData<ParsedDocumentRef>();
  const { notebook, gone } = useAccountNotebook(docId);
  // Later rereads keep the decision that the account lacks the notebook rather than remounting the view.
  const [goneFor, setGoneFor] = useState<string | null>(null);
  if (gone && goneFor !== docId) setGoneFor(docId);
  const viaLink = linkKey !== null && !notebook && goneFor === docId;
  return viaLink ? <LinkNotebookRoute key={`${docId}#${linkKey}`} linkKey={linkKey} /> : <NoteRoute />;
}
