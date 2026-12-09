const storageKey = (docId: string) => `remdo:link-key:${docId}`;

/**
 * Keeps a notebook link's key in this tab while its visitor signs in, since sign-in returns to the
 * notebook's path alone; the tab's address and history hold the key already.
 */
export function keepLinkKeyForSignIn(docId: string, key: string) {
  sessionStorage.setItem(storageKey(docId), key);
}

export function keptLinkKey(docId: string): string | null {
  return sessionStorage.getItem(storageKey(docId));
}

export function forgetKeptLinkKey(docId: string) {
  sessionStorage.removeItem(storageKey(docId));
}
