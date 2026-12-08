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
import { useEditorSession } from '#client/editor/view/EditorViewProvider';
import { CHILD_PREVIEW_LIMIT, SEARCH_RESULT_LIMIT } from '#client/search/limits';
import { rankNameMatches } from '#client/search/name-rank';
import { useNotebookNoteSearch } from './notebooks/notebook-note-search';
import type { NotebookNoteSearch } from './notebooks/notebook-note-search';
import { formatNavigationLabel } from '#client/ui/navigation-label';
import { trackAnalyticsEvent } from '#platform/analytics';
import type { NotebookEntry } from './notebooks/use-notebooks';

interface PointerPoint { clientX: number; clientY: number }

/** Other notebooks a notebook's document view lists after its notes: their names, then their notes. */
interface NotebookSearchTargets {
  entries: readonly NotebookEntry[];
  /** The open notebook, whose notes the document's own search finds. */
  current: string;
  /** The open notebook's name, which labels the note results these follow. */
  label: string;
  openRef: (ref: string) => void;
}

interface UseDocumentSearchModelOptions {
  focusEditorInput: () => boolean;
  setZoomNoteId: (noteId: string | null) => void;
  notebooks: NotebookSearchTargets;
}

/** A navigable result, in display order: the note results, the notebook results, then other notebooks' notes. */
export type SearchResultEntry = { key: string; optionId: string } & (
  | { kind: 'note'; result: SearchResult }
  | { kind: 'notebook'; notebook: NotebookEntry; label: string }
  | { kind: 'notebookNote'; ref: string; result: SearchResult }
);

/** Why other notebooks' notes can't be listed yet, if they can't. */
export type NotebookNotesStatus = Exclude<NotebookNoteSearch['status'], 'idle' | 'ready'> | null;

export interface DocumentSearchModel {
  activeResultOptionId?: string;
  results: SearchResultEntry[];
  hasMoreResults: boolean;
  hasMoreNotebookResults: boolean;
  hasMoreNotebookNoteResults: boolean;
  notebookNotesStatus: NotebookNotesStatus;
  /** Labels the note results while notebook results follow them. */
  noteResultsLabel: string | null;
  focusSearch: () => void;
  handleSearchBlur: () => void;
  handleSearchChange: (event: ChangeEvent<HTMLInputElement>) => void;
  handleSearchCompositionEnd: (event: CompositionEvent<HTMLInputElement>) => void;
  handleSearchCompositionStart: (_event: CompositionEvent<HTMLInputElement>) => void;
  handleSearchFocus: (event: FocusEvent<HTMLInputElement>) => void;
  handleSearchKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  handleAncestorClick: (event: ReactMouseEvent<HTMLElement>, noteId: string) => void;
  handleNotebookNoteAncestorClick: (event: ReactMouseEvent<HTMLElement>, ref: string) => void;
  handleResultClick: (event: ReactMouseEvent<HTMLElement>, entry: SearchResultEntry) => void;
  handleSearchResultPointerMove: (resultKey: string, point: PointerPoint) => void;
  handleSearchResultPointerLeave: () => void;
  highlightedResultKey: string | null;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  searchModeActive: boolean;
  searchModeRequested: boolean;
  searchQuery: string;
  searchResultsPending: boolean;
  searchResultsListboxId: string;
  searchResultsRef: React.RefObject<HTMLElement | null>;
}

const NO_NOTEBOOK_MATCHES = { entries: [] as NotebookEntry[], hasMore: false };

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
  notebooks,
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
  const lastPointRef = useRef<PointerPoint | null>(null);
  const pointedKeyRef = useRef<string | null>(null);
  const searchTrackedRef = useRef(false);

  // The host registers only an available document. A request belongs to one
  // opening/query/source, so an older completion cannot restore stale results.
  const editorSession = useEditorSession();
  const request = useMemo(
    () => searchModeRequested && editorSession
      ? { query: searchQuery }
      : null,
    [editorSession, searchModeRequested, searchQuery],
  );
  const [response, setResponse] = useState<{
    request: NonNullable<typeof request>;
    results: DocumentSearchResults | null;
  } | null>(null);

  useEffect(() => {
    if (!request || !editorSession) {
      return;
    }
    let current = true;
    const publish = (results: DocumentSearchResults | null) => {
      if (current) {
        setResponse({ request, results });
      }
    };
    void editorSession.search({
      query: request.query,
      limit: SEARCH_RESULT_LIMIT,
      childPreviewLimit: CHILD_PREVIEW_LIMIT,
    }).then(publish, () => publish(null));
    return () => {
      current = false;
    };
  }, [editorSession, request]);

  const searchResults = request && response?.request === request ? response.results : null;
  const searchResultsPending = request !== null && response?.request !== request;
  const searchModeActive = request !== null && (searchResultsPending || searchResults !== null);

  const notebookEntries = notebooks.entries;
  // Names join the notes found for the same query, so the first result keeps its place.
  const notebookMatches = useMemo(() => {
    if (!searchResults || searchQuery.trim().length === 0) return NO_NOTEBOOK_MATCHES;
    const ranked = rankNameMatches(notebookEntries, searchQuery, (entry) => formatNavigationLabel(entry.getText(), Number.POSITIVE_INFINITY));
    return { entries: ranked.slice(0, SEARCH_RESULT_LIMIT), hasMore: ranked.length > SEARCH_RESULT_LIMIT };
  }, [searchQuery, searchResults, notebookEntries]);
  // Joins once the editor session answers too, so a fast server can't take the first place.
  const notebookNoteSearch = useNotebookNoteSearch(
    searchQuery,
    notebooks.current,
    request !== null && notebookEntries.length > 0,
  );
  const notebookNotes = searchResults ? notebookNoteSearch : null;
  const { status } = notebookNoteSearch;
  const notebookNotesStatus: NotebookNotesStatus = searchResults && status !== 'ready' && status !== 'idle' ? status : null;
  const navigationCandidates = useMemo((): SearchResultEntry[] => {
    if (!searchModeActive) return [];
    const optionId = (key: string) => `${searchResultsListboxId}-option-${key}`;
    return [
      ...(searchResults?.flatResults ?? []).map((result): SearchResultEntry => {
        const key = `note:${result.note.id}`;
        return { key, optionId: optionId(key), kind: 'note', result };
      }),
      ...notebookMatches.entries.map((notebook): SearchResultEntry => {
        const key = `notebook:${notebook.getId()}`;
        const label = formatNavigationLabel(notebook.getText(), Number.POSITIVE_INFINITY);
        return { key, optionId: optionId(key), kind: 'notebook', notebook, label };
      }),
      ...(notebookNotes?.matches ?? []).map(({ ref, result }): SearchResultEntry => {
        const key = `notebook-note:${ref}`;
        return { key, optionId: optionId(key), kind: 'notebookNote', ref, result };
      }),
    ];
  }, [searchModeActive, searchResults, searchResultsListboxId, notebookMatches, notebookNotes]);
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

  const { openRef } = notebooks;
  const acceptResult = (entry: SearchResultEntry) => {
    if (entry.kind === 'note') {
      acceptNote(entry.result.note.id);
      return;
    }
    closeSearch();
    openRef(entry.kind === 'notebook' ? entry.notebook.getId() : entry.ref);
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

  const handleNotebookNoteAncestorClick = (event: ReactMouseEvent<HTMLElement>, ref: string) => {
    if (event.button === 0) {
      closeSearch();
      openRef(ref);
    }
  };

  useEffect(() => {
    if (!searchModeActive) return;
    // Bubbles to the window after the row's handler, which so sees the move before this one.
    const record = ({ clientX, clientY }: MouseEvent) => { lastPointRef.current = { clientX, clientY }; };
    globalThis.addEventListener('mousemove', record);
    return () => {
      globalThis.removeEventListener('mousemove', record);
      lastPointRef.current = null;
      pointedKeyRef.current = null;
    };
  }, [searchModeActive]);

  const handleSearchResultPointerMove = (resultKey: string, { clientX, clientY }: PointerPoint) => {
    const last = lastPointRef.current;
    // WebKit sends moves without motion after layout changes, as when a result appears under the pointer.
    if (last?.clientX === clientX && last.clientY === clientY) return;
    // Motion within the row last pointed at keeps a highlight the arrow keys moved since.
    if (pointedKeyRef.current === resultKey) return;
    pointedKeyRef.current = resultKey;
    setHighlightedKey(resultKey);
  };

  const handleSearchResultPointerLeave = () => {
    pointedKeyRef.current = null;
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
  const followed = notebookMatches.entries.length > 0 || (notebookNotes?.matches.length ?? 0) > 0 || notebookNotesStatus !== null;
  return {
    activeResultOptionId: navigationCandidates.find((candidate) => candidate.key === highlightedResultKey)?.optionId,
    results: navigationCandidates,
    hasMoreResults: searchResults?.hasMore ?? false,
    hasMoreNotebookResults: notebookMatches.hasMore,
    hasMoreNotebookNoteResults: notebookNotes?.hasMore ?? false,
    notebookNotesStatus,
    noteResultsLabel: hasNoteResults && followed ? `In ${notebooks.label}` : null,
    focusSearch,
    handleSearchBlur,
    handleSearchChange,
    handleSearchCompositionEnd,
    handleSearchCompositionStart,
    handleSearchFocus,
    handleSearchKeyDown,
    handleAncestorClick,
    handleNotebookNoteAncestorClick,
    handleResultClick,
    handleSearchResultPointerMove,
    handleSearchResultPointerLeave,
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
