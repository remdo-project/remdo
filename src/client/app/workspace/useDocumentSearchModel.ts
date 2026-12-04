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
import { useWorkspaceNoteSearch } from './workspaces/workspace-note-search';
import type { WorkspaceNoteMatch } from './workspaces/workspace-note-search';
import { formatNavigationLabel } from '#client/ui/navigation-label';
import { trackAnalyticsEvent } from '#platform/analytics';
import type { WorkspaceEntry } from './workspaces/use-workspaces';

// Direct children shown in each result row's preview (the row reports "+N more"
// for the remainder); kept beside the result limit since both bound the work the
// capped collection walk does per result.
const CHILD_PREVIEW_LIMIT = 2;

/** Other workspaces a workspace's document view lists after its notes: their names, then their notes. */
interface WorkspaceSearchTargets {
  entries: readonly WorkspaceEntry[];
  /** The open workspace, whose notes the document's own search finds. */
  current: string;
  /** The open workspace's name, which labels the note results these follow. */
  label: string;
  open: (workspace: WorkspaceEntry) => void;
  /** Opens another workspace's note, or the workspace itself, by its note reference. */
  openRef: (ref: string) => void;
}

interface UseDocumentSearchModelOptions {
  focusEditorInput: () => boolean;
  setZoomNoteId: (noteId: string | null) => void;
  workspaces?: WorkspaceSearchTargets;
}

// Ask only for the first results and whether more exist; refining the query
// reaches further matches without rendering the whole document.
const SEARCH_RESULT_LIMIT = 5;

/** A navigable result, in display order: the note results, the workspace results, then other workspaces' notes. */
export type SearchResultEntry = { key: string; optionId: string } & (
  | { kind: 'note'; result: SearchResult }
  | { kind: 'workspace'; workspace: WorkspaceEntry; label: string }
  | { kind: 'workspaceNote'; match: WorkspaceNoteMatch }
);

/** Other workspaces' notes while they can't be listed. */
export type WorkspaceNotesStatus = 'pending' | 'offline' | 'failed' | null;

export interface DocumentSearchModel {
  activeResultOptionId?: string;
  results: SearchResultEntry[];
  hasMoreResults: boolean;
  hasMoreWorkspaceResults: boolean;
  hasMoreWorkspaceNoteResults: boolean;
  workspaceNotesStatus: WorkspaceNotesStatus;
  /** Labels the note results while workspace results follow them. */
  noteResultsLabel: string | null;
  focusSearch: () => void;
  handleSearchBlur: () => void;
  handleSearchChange: (event: ChangeEvent<HTMLInputElement>) => void;
  handleSearchCompositionEnd: (event: CompositionEvent<HTMLInputElement>) => void;
  handleSearchCompositionStart: (_event: CompositionEvent<HTMLInputElement>) => void;
  handleSearchFocus: (event: FocusEvent<HTMLInputElement>) => void;
  handleSearchKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  handleAncestorClick: (event: ReactMouseEvent<HTMLElement>, noteId: string) => void;
  handleWorkspaceNoteAncestorClick: (event: ReactMouseEvent<HTMLElement>, ref: string) => void;
  handleResultClick: (event: ReactMouseEvent<HTMLElement>, entry: SearchResultEntry) => void;
  handleSearchResultPointerEnter: (resultKey: string) => void;
  highlightedResultKey: string | null;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  searchModeActive: boolean;
  searchModeRequested: boolean;
  searchQuery: string;
  searchResultsPending: boolean;
  searchResultsListboxId: string;
  searchResultsRef: React.RefObject<HTMLElement | null>;
}

const NO_WORKSPACE_MATCHES = { entries: [] as WorkspaceEntry[], hasMore: false };

function getNextHighlightedKey(
  candidates: readonly SearchResultEntry[],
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
  candidates: readonly SearchResultEntry[],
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

  const workspaceEntries = workspaces?.entries;
  // Names join the notes found for the same query, so the first result keeps its place.
  const workspaceMatches = useMemo(() => {
    if (!workspaceEntries || !searchResults || searchQuery.trim().length === 0) return NO_WORKSPACE_MATCHES;
    const ranked = rankNameMatches(workspaceEntries, searchQuery, (entry) => formatNavigationLabel(entry.getText(), Number.POSITIVE_INFINITY));
    return { entries: ranked.slice(0, SEARCH_RESULT_LIMIT), hasMore: ranked.length > SEARCH_RESULT_LIMIT };
  }, [searchQuery, searchResults, workspaceEntries]);
  // Joins once the open document answers too, so a fast server can't take the first place.
  const workspaceNoteSearch = useWorkspaceNoteSearch(
    searchQuery,
    workspaces?.current ?? null,
    request !== null && (workspaceEntries?.length ?? 0) > 0,
  );
  const workspaceNotes = searchResults && workspaceNoteSearch.status === 'ready' ? workspaceNoteSearch : null;
  const workspaceNotesStatus: WorkspaceNotesStatus = searchResults && workspaceNoteSearch.status !== 'ready' && workspaceNoteSearch.status !== 'idle'
    ? workspaceNoteSearch.status
    : null;
  const navigationCandidates = useMemo((): SearchResultEntry[] => {
    if (!searchModeActive) return [];
    const optionId = (key: string) => `${searchResultsListboxId}-option-${key}`;
    return [
      ...(searchResults?.flatResults ?? []).map((result): SearchResultEntry => {
        const key = `note:${result.note.id}`;
        return { key, optionId: optionId(key), kind: 'note', result };
      }),
      ...workspaceMatches.entries.map((workspace): SearchResultEntry => {
        const key = `workspace:${workspace.getId()}`;
        const label = formatNavigationLabel(workspace.getText(), Number.POSITIVE_INFINITY);
        return { key, optionId: optionId(key), kind: 'workspace', workspace, label };
      }),
      ...(workspaceNotes?.matches ?? []).map((match): SearchResultEntry => {
        const key = `workspace-note:${match.ref}`;
        return { key, optionId: optionId(key), kind: 'workspaceNote', match };
      }),
    ];
  }, [searchModeActive, searchResults, searchResultsListboxId, workspaceMatches, workspaceNotes]);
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

  const closeSearch = useCallback(() => {
    setSearchModeRequested(false);
    searchTrackedRef.current = false;
  }, []);

  const acceptNote = useCallback((noteId: string) => {
    setZoomNoteId(noteId);
    closeSearch();
    queueMicrotask(() => {
      focusEditorInput();
    });
  }, [closeSearch, focusEditorInput, setZoomNoteId]);

  const openWorkspace = workspaces?.open;
  const openRef = workspaces?.openRef;
  const acceptResult = (entry: SearchResultEntry) => {
    if (entry.kind === 'note') {
      acceptNote(entry.result.note.id);
      return;
    }
    closeSearch();
    if (entry.kind === 'workspace') openWorkspace?.(entry.workspace);
    else openRef?.(entry.match.ref);
  };

  const dismissSearch = useCallback(() => {
    closeSearch();
    setSearchInputComposing(false);
  }, [closeSearch]);

  const focusSearch = useCallback(() => {
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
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
      focusSearch();
    };

    document.addEventListener('keydown', handleFindShortcut);
    return () => {
      document.removeEventListener('keydown', handleFindShortcut);
    };
  }, [focusSearch]);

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
    if (highlighted) {
      acceptResult(highlighted);
    }
  };

  const handleResultClick = (event: ReactMouseEvent<HTMLElement>, entry: SearchResultEntry) => {
    if (event.button === 0) {
      acceptResult(entry);
    }
  };

  const handleAncestorClick = (event: ReactMouseEvent<HTMLElement>, noteId: string) => {
    if (event.button === 0) {
      acceptNote(noteId);
    }
  };

  const handleWorkspaceNoteAncestorClick = (event: ReactMouseEvent<HTMLElement>, ref: string) => {
    if (event.button === 0) {
      closeSearch();
      openRef?.(ref);
    }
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
  const hasNoteResults = (searchResults?.flatResults.length ?? 0) > 0;
  const followed = workspaceMatches.entries.length > 0 || (workspaceNotes?.matches.length ?? 0) > 0 || workspaceNotesStatus !== null;
  return {
    activeResultOptionId: navigationCandidates.find((candidate) => candidate.key === highlightedResultKey)?.optionId,
    results: navigationCandidates,
    hasMoreResults: searchResults?.hasMore ?? false,
    hasMoreWorkspaceResults: workspaceMatches.hasMore,
    hasMoreWorkspaceNoteResults: workspaceNotes?.hasMore ?? false,
    workspaceNotesStatus,
    noteResultsLabel: workspaces && hasNoteResults && followed ? `In ${workspaces.label}` : null,
    focusSearch,
    handleSearchBlur,
    handleSearchChange,
    handleSearchCompositionEnd,
    handleSearchCompositionStart,
    handleSearchFocus,
    handleSearchKeyDown,
    handleAncestorClick,
    handleWorkspaceNoteAncestorClick,
    handleResultClick,
    handleSearchResultPointerEnter,
    highlightedResultKey,
    searchInputRef,
    searchModeActive,
    searchModeRequested,
    searchQuery,
    searchResultsPending,
    searchResultsListboxId,
    searchResultsRef,
  };
}
