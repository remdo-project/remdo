import type {
  ChangeEvent,
  CompositionEvent,
  FocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from 'react';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import type { DocumentSearchResults, SearchResult } from '#note-sdk';
import { useOpenDocument } from '#client/editor/view/EditorViewProvider';
import { rankNameMatches } from '#client/search/name-rank';
import { formatNavigationLabel } from '#client/ui/navigation-label';
import { trackAnalyticsEvent } from '#platform/analytics';
import type { WorkspaceEntry } from './workspaces/use-workspaces';

// Direct children shown in each result row's preview (the row reports "+N more"
// for the remainder); kept beside the result limit since both bound the work the
// capped collection walk does per result.
const CHILD_PREVIEW_LIMIT = 2;

/** Other workspaces a workspace's document view lists after its notes, when their name matches. */
export interface WorkspaceSearchTargets {
  entries: readonly WorkspaceEntry[];
  open: (workspace: WorkspaceEntry) => void;
}

interface UseDocumentSearchModelOptions {
  focusEditorInput: () => boolean;
  setZoomNoteId: (noteId: string | null) => void;
  workspaces?: WorkspaceSearchTargets;
}

// Ask only for the first results and whether more exist; refining the query
// reaches further matches without rendering the whole document.
const SEARCH_RESULT_LIMIT = 5;

type SearchCandidate =
  | { key: string; kind: 'note'; noteId: string }
  | { key: string; kind: 'workspace'; workspace: WorkspaceEntry };

export const noteResultKey = (noteId: string) => `note:${noteId}`;
export const workspaceResultKey = (workspace: WorkspaceEntry) => `workspace:${workspace.getId()}`;

export interface DocumentSearchModel {
  activeResultOptionId?: string;
  flatResults: SearchResult[];
  hasMoreResults: boolean;
  workspaceResults: WorkspaceEntry[];
  hasMoreWorkspaceResults: boolean;
  handleSearchBlur: () => void;
  handleSearchChange: (event: ChangeEvent<HTMLInputElement>) => void;
  handleSearchCompositionEnd: (event: CompositionEvent<HTMLInputElement>) => void;
  handleSearchCompositionStart: (_event: CompositionEvent<HTMLInputElement>) => void;
  handleSearchFocus: (event: FocusEvent<HTMLInputElement>) => void;
  handleSearchKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  handleSearchResultClick: (event: ReactMouseEvent<HTMLElement>, noteId: string) => void;
  handleSearchResultPointerEnter: (resultKey: string) => void;
  handleWorkspaceResultClick: (event: ReactMouseEvent<HTMLElement>, workspace: WorkspaceEntry) => void;
  highlightedResultKey: string | null;
  resultOptionId: (resultKey: string) => string | undefined;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  searchModeActive: boolean;
  searchModeRequested: boolean;
  searchQuery: string;
  searchResultsPending: boolean;
  searchResultsListboxId: string;
  searchResultsRef: React.RefObject<HTMLElement | null>;
}

const EMPTY_SEARCH_RESULTS: SearchResult[] = [];
const EMPTY_WORKSPACE_RESULTS: WorkspaceEntry[] = [];

function getNextHighlightedKey(
  candidates: readonly SearchCandidate[],
  highlightedKey: string | null,
  direction: 'up' | 'down'
): string | null {
  if (candidates.length === 0) {
    return null;
  }

  if (!highlightedKey) {
    return candidates[0]!.key;
  }

  const currentIndex = candidates.findIndex((candidate) => candidate.key === highlightedKey);
  if (currentIndex === -1) {
    return candidates[0]!.key;
  }

  const delta = direction === 'down' ? 1 : -1;
  const nextIndex = Math.max(0, Math.min(candidates.length - 1, currentIndex + delta));
  return candidates[nextIndex]!.key;
}

function resolveHighlightedKey(
  candidates: readonly SearchCandidate[],
  highlightedKey: string | null,
  searchModeActive: boolean
): string | null {
  if (!searchModeActive || candidates.length === 0) {
    return null;
  }

  if (highlightedKey && candidates.some((candidate) => candidate.key === highlightedKey)) {
    return highlightedKey;
  }

  return candidates[0]!.key;
}

export function useDocumentSearchModel({
  focusEditorInput,
  setZoomNoteId,
  workspaces,
}: UseDocumentSearchModelOptions): DocumentSearchModel {
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchResultsRef = useRef<HTMLElement | null>(null);
  const searchResultsListboxId = useId();
  const [searchQuery, setSearchQuery] = useState('');
  const [searchModeRequested, setSearchModeRequested] = useState(false);
  const [highlightedKey, setHighlightedKey] = useReducer(
    (_current: string | null, next: string | null) => next,
    null
  );
  const [searchInputComposing, setSearchInputComposing] = useState(false);
  const pendingEditorFocusAfterSearchExitRef = useRef(false);
  const searchTrackedRef = useRef(false);

  // The host registers only an available document. A request belongs to one
  // opening/query/source, so an older completion cannot restore stale results.
  const openDocument = useOpenDocument();
  const request = useMemo(
    () => searchModeRequested && openDocument
      ? { query: searchQuery }
      : null,
    [openDocument, searchModeRequested, searchQuery],
  );
  const [response, setResponse] = useState<{
    request: NonNullable<typeof request>;
    results: DocumentSearchResults | null;
  } | null>(null);

  useEffect(() => {
    if (!request || !openDocument) {
      return;
    }
    let current = true;
    const publish = (results: DocumentSearchResults | null) => {
      if (current) {
        setResponse({ request, results });
      }
    };
    void openDocument.search({
      query: request.query,
      limit: SEARCH_RESULT_LIMIT,
      childPreviewLimit: CHILD_PREVIEW_LIMIT,
    }).then(publish, () => publish(null));
    return () => {
      current = false;
    };
  }, [openDocument, request]);

  const searchResults = request && response?.request === request ? response.results : null;
  const searchResultsPending = request !== null && response?.request !== request;
  const searchModeActive = request !== null && (searchResultsPending || searchResults !== null);

  const flatResults = searchResults?.flatResults ?? EMPTY_SEARCH_RESULTS;
  const workspaceEntries = workspaces?.entries;
  // Names join the notes found for the same query, so the first result keeps its place.
  const workspaceMatches = useMemo(
    () => workspaceEntries && searchResults && searchQuery.trim().length > 0
      ? rankNameMatches(workspaceEntries, searchQuery, (entry) => formatNavigationLabel(entry.getText(), Number.POSITIVE_INFINITY))
      : EMPTY_WORKSPACE_RESULTS,
    [searchQuery, searchResults, workspaceEntries],
  );
  const workspaceResults = useMemo(() => workspaceMatches.slice(0, SEARCH_RESULT_LIMIT), [workspaceMatches]);
  const navigationCandidates = useMemo((): SearchCandidate[] => searchModeActive
    ? [
      ...flatResults.map((result): SearchCandidate => ({ key: noteResultKey(result.note.id), kind: 'note', noteId: result.note.id })),
      ...workspaceResults.map((workspace): SearchCandidate => ({ key: workspaceResultKey(workspace), kind: 'workspace', workspace })),
    ]
    : [], [flatResults, searchModeActive, workspaceResults]);
  const resolvedHighlightedKey = useMemo(
    () => resolveHighlightedKey(navigationCandidates, highlightedKey, searchModeActive),
    [highlightedKey, navigationCandidates, searchModeActive]
  );

  useEffect(() => {
    if (searchModeActive || !pendingEditorFocusAfterSearchExitRef.current) {
      return;
    }
    pendingEditorFocusAfterSearchExitRef.current = false;
    focusEditorInput();
  }, [focusEditorInput, searchModeActive]);

  useEffect(() => {
    if (highlightedKey === resolvedHighlightedKey) {
      return;
    }
    setHighlightedKey(resolvedHighlightedKey);
  }, [highlightedKey, resolvedHighlightedKey]);

  const closeSearchAndFocusEditor = useCallback(() => {
    setSearchModeRequested(false);
    searchTrackedRef.current = false;
    queueMicrotask(() => {
      focusEditorInput();
    });
  }, [focusEditorInput]);

  const acceptSearchResult = useCallback((noteId: string) => {
    setZoomNoteId(noteId);
    closeSearchAndFocusEditor();
  }, [closeSearchAndFocusEditor, setZoomNoteId]);

  const openWorkspace = workspaces?.open;
  const acceptWorkspaceResult = useCallback((workspace: WorkspaceEntry) => {
    setSearchModeRequested(false);
    searchTrackedRef.current = false;
    openWorkspace?.(workspace);
  }, [openWorkspace]);

  const dismissSearch = useCallback(() => {
    setSearchModeRequested(false);
    setSearchInputComposing(false);
    searchTrackedRef.current = false;
  }, []);

  useEffect(() => {
    const handleFindShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.shiftKey) {
        return;
      }
      const isFindShortcut = event.code === 'KeyF' || (!!event.key && event.key.toLowerCase() === 'f');
      if (!isFindShortcut || (!event.metaKey && !event.ctrlKey)) {
        return;
      }

      const searchInput = searchInputRef.current;
      if (!searchInput || document.activeElement === searchInput) {
        return;
      }

      event.preventDefault();
      searchInput.focus();
      searchInput.select();
    };

    document.addEventListener('keydown', handleFindShortcut);
    return () => {
      document.removeEventListener('keydown', handleFindShortcut);
    };
  }, []);

  useEffect(() => {
    if (!searchModeActive) {
      return;
    }

    const handlePointerDownOutsideSearch = (event: PointerEvent) => {
      if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) {
        return;
      }

      const target = event.target;
      if (!(target instanceof Node)) {
        return;
      }
      if (searchInputRef.current?.contains(target) || searchResultsRef.current?.contains(target)) {
        return;
      }

      dismissSearch();
    };

    document.addEventListener('pointerdown', handlePointerDownOutsideSearch, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDownOutsideSearch, true);
    };
  }, [dismissSearch, searchModeActive]);

  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || searchInputComposing) {
      return;
    }

    if (event.key === 'Escape' && !event.altKey && !event.metaKey && !event.ctrlKey) {
      if (focusEditorInput()) {
        event.preventDefault();
        return;
      }
      pendingEditorFocusAfterSearchExitRef.current = true;
      event.preventDefault();
      event.currentTarget.blur();
      return;
    }

    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) {
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlightedKey(getNextHighlightedKey(navigationCandidates, resolvedHighlightedKey, 'down'));
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlightedKey(getNextHighlightedKey(navigationCandidates, resolvedHighlightedKey, 'up'));
      return;
    }

    if (event.key !== 'Enter') {
      return;
    }

    event.preventDefault();
    const highlighted = navigationCandidates.find((candidate) => candidate.key === resolvedHighlightedKey);
    if (highlighted?.kind === 'note') {
      acceptSearchResult(highlighted.noteId);
    } else if (highlighted?.kind === 'workspace') {
      acceptWorkspaceResult(highlighted.workspace);
    }
  };

  const handleSearchResultClick = (event: ReactMouseEvent<HTMLElement>, noteId: string) => {
    if (event.button !== 0) {
      return;
    }
    acceptSearchResult(noteId);
  };

  const handleWorkspaceResultClick = (event: ReactMouseEvent<HTMLElement>, workspace: WorkspaceEntry) => {
    if (event.button !== 0) {
      return;
    }
    acceptWorkspaceResult(workspace);
  };

  const handleSearchResultPointerEnter = (resultKey: string) => {
    setHighlightedKey(resultKey);
  };

  const handleSearchFocus = (_event: FocusEvent<HTMLInputElement>) => {
    setSearchModeRequested(true);
  };

  const handleSearchBlur = () => {
    dismissSearch();
  };

  const handleSearchChange = (event: ChangeEvent<HTMLInputElement>) => {
    const nextQuery = event.currentTarget.value;
    if (!searchTrackedRef.current && nextQuery.trim().length > 0) {
      searchTrackedRef.current = true;
      trackAnalyticsEvent('search-used');
    }
    setSearchQuery(nextQuery);
  };

  const handleSearchCompositionStart = (_event: CompositionEvent<HTMLInputElement>) => {
    setSearchInputComposing(true);
  };

  const handleSearchCompositionEnd = (_event: CompositionEvent<HTMLInputElement>) => {
    setSearchInputComposing(false);
  };

  const highlightedResultKey = searchModeActive ? resolvedHighlightedKey : null;
  const resultOptionId = (resultKey: string) => {
    const index = navigationCandidates.findIndex((candidate) => candidate.key === resultKey);
    return index >= 0 ? `${searchResultsListboxId}-option-${index}` : undefined;
  };
  return {
    activeResultOptionId: highlightedResultKey ? resultOptionId(highlightedResultKey) : undefined,
    flatResults,
    hasMoreResults: searchResults?.hasMore ?? false,
    workspaceResults,
    hasMoreWorkspaceResults: workspaceMatches.length > workspaceResults.length,
    handleSearchBlur,
    handleSearchChange,
    handleSearchCompositionEnd,
    handleSearchCompositionStart,
    handleSearchFocus,
    handleSearchKeyDown,
    handleSearchResultClick,
    handleSearchResultPointerEnter,
    handleWorkspaceResultClick,
    highlightedResultKey,
    resultOptionId,
    searchInputRef,
    searchModeActive,
    searchModeRequested,
    searchQuery,
    searchResultsPending,
    searchResultsListboxId,
    searchResultsRef,
  };
}
