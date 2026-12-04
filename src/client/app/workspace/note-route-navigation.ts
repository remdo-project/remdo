import { useCallback } from 'react';
import { useLocation, useNavigate, useNavigationType, useSearchParams } from 'react-router-dom';
import { createDocumentPath } from '#document-routes';
import { FOCUS_DOCUMENT_SEARCH_STATE } from './useDocumentSearchShortcut';

export function useNoteRouteNavigation(docId: string) {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const navigateToZoomNote = useCallback((noteId: string | null, zoomRequestId: number) => {
    const nextSearch = searchParams.toString();
    const pathname = createDocumentPath(docId, noteId);
    void navigate(
      {
        pathname,
        search: nextSearch ? `?${nextSearch}` : '',
      },
      { replace: true, state: { zoomRequestId } }
    );
  }, [docId, navigate, searchParams]);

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
