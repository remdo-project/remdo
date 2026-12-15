import { useCallback } from 'react';
import { useLocation, useNavigate, useNavigationType, useSearchParams } from 'react-router-dom';
import { createDocumentPath, parseDocumentRef } from '#document-routes';
import { FOCUS_DOCUMENT_SEARCH_STATE } from './useDocumentSearchShortcut';

export function useNoteRouteNavigation(docId: string) {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  // A notebook link keeps its key there, so a zoomed note's address still opens.
  const { hash } = useLocation();

  const navigateToZoomNote = useCallback((noteId: string | null, zoomRequestId: number, history?: 'push') => {
    const nextSearch = searchParams.toString();
    const pathname = createDocumentPath(docId, noteId);
    void navigate(
      {
        pathname,
        search: nextSearch ? `?${nextSearch}` : '',
        hash,
      },
      { replace: history !== 'push', state: { zoomRequestId } }
    );
  }, [docId, hash, navigate, searchParams]);

  const navigateHome = useCallback(() => { void navigate('/'); }, [navigate]);
  const navigateHomeToSearch = useCallback(() => {
    void navigate('/', { state: FOCUS_DOCUMENT_SEARCH_STATE });
  }, [navigate]);

  return { navigateHome, navigateHomeToSearch, navigateToZoomNote };
}

export function useZoomRequestId(): number | undefined {
  const location = useLocation();
  const navigationType = useNavigationType();
  // History traversal is a new navigation intent, even when its entry was
  // originally created by an older zoom request.
  return navigationType === 'REPLACE'
    ? (location.state as { zoomRequestId?: number } | null)?.zoomRequestId
    : undefined;
}

/** Opens a note, or a notebook, by the reference a Read returned. */
export function useOpenNoteRef() {
  const navigate = useNavigate();
  return useCallback((ref: string) => {
    const parsed = parseDocumentRef(ref);
    if (parsed) void navigate(createDocumentPath(parsed.docId, parsed.noteId));
  }, [navigate]);
}
