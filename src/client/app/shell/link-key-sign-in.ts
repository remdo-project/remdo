import { getTabStorage } from '#client/app/session/client';
import { createPostAuthNextSearch, createSignInPath } from '#client/app/session/post-auth-path';
import { parseDocumentRef, readLinkKey } from '#document-routes';

const storageKey = (docId: string) => `remdo-link-key:${docId}`;
const DOCUMENT_PATH = /^\/n\/([^/]+)$/u;

/**
 * Signing in from a link's address: back to its notebook, the key waiting in the tab meanwhile,
 * since sign-in carries only a path; the tab's address and history hold the key already.
 */
export function linkSignIn({ pathname, search, hash }: { pathname: string; search: string; hash: string }) {
  const key = readLinkKey(hash);
  const docId = parseDocumentRef(DOCUMENT_PATH.exec(pathname)?.[1])?.docId;
  if (!key || !docId) return null;
  return {
    href: createSignInPath(createPostAuthNextSearch({ pathname, search })),
    keep: (click: Pick<MouseEvent, 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>) => {
      // A modified click signs in from another tab or window, whose storage this tab's isn't.
      if (click.altKey || click.ctrlKey || click.metaKey || click.shiftKey) return;
      getTabStorage()?.setItem(storageKey(docId), key);
    },
  };
}

export function keptLinkKey(docId: string): string | null {
  return getTabStorage()?.getItem(storageKey(docId)) ?? null;
}

export function forgetKeptLinkKey(docId: string) {
  getTabStorage()?.removeItem(storageKey(docId));
}
