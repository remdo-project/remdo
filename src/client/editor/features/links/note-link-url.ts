import { parseDocumentRef } from '#document-routes';
import { normalizeNoteId } from '#domain/notes/ids';

interface NoteLink {
  noteId: string;
  docId: string;
}

interface OwnedNoteLinkUrlOptions {
  currentDocId?: string;
  currentOrigin?: string;
}

// Temporary base so URL() can parse relative note-link paths in non-browser contexts.
// Drop once callers provide normalized absolute note-link input.
const URL_PARSE_BASE = 'http://localhost';
const NOTE_LINK_PATH_PATTERN = /^\/n\/([^/]+)$/;
const URL_SCHEME_PATTERN = /^[a-z][a-z\d+.-]*:/i;

export function parseNoteLinkUrl(url: string, currentDocId?: string): NoteLink | null {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url, URL_PARSE_BASE);
  } catch {
    return null;
  }
  // Canonicalize note links by pathname only. Query/hash are intentionally
  // ignored because RemDo note-link identity is docId + noteId.

  const match = NOTE_LINK_PATH_PATTERN.exec(parsedUrl.pathname);
  if (!match) {
    return null;
  }

  const parsedRef = parseDocumentRef(match[1]);
  if (!parsedRef?.noteId) {
    return null;
  }
  if (currentDocId && parsedRef.docId === currentDocId) {
    return { docId: currentDocId, noteId: parsedRef.noteId };
  }
  return { docId: parsedRef.docId, noteId: parsedRef.noteId };
}

export function parseOwnedNoteLinkUrl(url: string, options: OwnedNoteLinkUrlOptions = {}): NoteLink | null {
  const { currentDocId, currentOrigin } = options;
  const hasOwnOrigin = URL_SCHEME_PATTERN.test(url) || url.startsWith('//');
  if (hasOwnOrigin) {
    if (!currentOrigin) {
      return null;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url, currentOrigin);
    } catch {
      return null;
    }
    if (parsedUrl.origin !== currentOrigin) {
      return null;
    }
  }

  return parseNoteLinkUrl(url, currentDocId);
}

/** The note of notebook `docId` that a `note:` reference or an owned note-link URL targets. */
export function resolveNoteLinkTarget(url: string, docId: string): string | null {
  if (url.startsWith('note:')) {
    const ref = url.slice(5);
    const local = normalizeNoteId(ref);
    if (local) return local;
    const parsed = parseDocumentRef(ref);
    return parsed?.docId === docId ? parsed.noteId : null;
  }
  const currentOrigin = typeof location === 'undefined' ? undefined : location.origin;
  const parsed = parseOwnedNoteLinkUrl(url, { currentOrigin });
  return parsed?.docId === docId ? parsed.noteId : null;
}
