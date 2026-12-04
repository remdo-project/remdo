import { TextInput, VisuallyHidden } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import type { ChangeEvent, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { DocumentNote, DocumentSourceNote } from '#note-sdk';
import { useCoarsePointer } from '#client/browser/useCoarsePointer';
import { rankNameMatches } from '#client/search/name-rank';
import { tokenizeQuery } from '#client/search/query-match';
import { useWorkspaceNoteSearch } from '../workspaces/workspace-note-search';
import type { WorkspaceNoteMatch, WorkspaceNoteSearch } from '../workspaces/workspace-note-search';
import { truncationNotice } from '#client/search/limits';
import { formatNavigationLabel } from '#client/ui/navigation-label';
import { SearchResultContext, SearchResultLabel } from '../SearchResultRow';
import { searchResultAccessibleName } from '../search-result-name';
import { useDocumentSearchShortcut } from '../useDocumentSearchShortcut';
import { isWorkspaceEntry } from '../workspaces/use-workspaces';
import type { WorkspaceEntry } from '../workspaces/use-workspaces';
import { hasDocumentActions } from './document-actions';
import { DocumentMenu } from './DocumentMenu';
import { useDocumentDialogs } from './useDocumentDialogs';

type HomeEntry = DocumentNote | WorkspaceEntry;

export interface HomeViewProps {
  focusSearchRequested?: boolean;
  sources: readonly DocumentSourceNote[];
  workspaces?: readonly WorkspaceEntry[];
  onSelectDocument: (docId: string) => void;
  onSelectWorkspace?: (workspace: WorkspaceEntry) => void;
  onOpenNoteRef: (ref: string) => void;
  onCreateDocument: () => void;
  onCreateWorkspace: () => void;
  onUploadDocument: (file: File) => void;
}

type ActiveInput = 'pointer' | 'keyboard';
type ActivationSource = ActiveInput | 'focus';
type LastInput = ActiveInput | 'touch';

const hasOpenMenu = (root: HTMLElement | null) => root?.querySelector('.document-menu-button[aria-expanded="true"]') != null;

const MODIFIER_KEYS = new Set([
  'Alt', 'AltGraph', 'CapsLock', 'Control', 'Fn', 'FnLock', 'Hyper', 'Meta', 'NumLock', 'ScrollLock', 'Shift', 'Super',
  'Symbol', 'SymbolLock', 'OS', 'Win',
]);

const documentIdOf = (element: Element | null) => element?.closest<HTMLElement>('[data-home-row]')?.dataset.homeRow;

function matchCount(documents: number, notes: number): string {
  const counted = `${documents} ${documents === 1 ? 'document' : 'documents'}`;
  return notes > 0 ? `${counted}, ${notes} ${notes === 1 ? 'note' : 'notes'}` : counted;
}

function filterHomeDocuments(documents: readonly HomeEntry[], query: string): HomeEntry[] {
  return rankNameMatches(documents, query, (document) => formatNavigationLabel(document.getText(), Number.POSITIVE_INFINITY));
}

const NOTES_STATUS: Partial<Record<WorkspaceNoteSearch['status'], string>> = {
  pending: 'Searching notes…',
  offline: 'Searching notes needs a connection',
  failed: 'Could not search notes',
};

const noteRowId = (match: WorkspaceNoteMatch) => `note:${match.ref}`;

/** A list row the active row can be: its input chooses it, and it shows when it's chosen. */
function HomeRow({ id, className, highlightId, highlightInput, menuTargetId, onActivate, children }: {
  id: string;
  className: string;
  highlightId: string | null;
  highlightInput: ActiveInput;
  menuTargetId?: string | null;
  onActivate: (rowId: string, source: ActivationSource) => void;
  children: ReactNode;
}) {
  return (
    <li
      className={className}
      data-highlighted={id === highlightId ? highlightInput : undefined}
      data-home-row={id}
      data-menu-target={id === menuTargetId ? true : undefined}
      onFocus={() => onActivate(id, 'focus')}
      onKeyDownCapture={(event) => {
        if (!MODIFIER_KEYS.has(event.key)) onActivate(id, 'keyboard');
      }}
    >
      {children}
    </li>
  );
}

function NoteGroup({
  matches,
  hasMore,
  status,
  query,
  highlightId,
  highlightInput,
  onOpen,
  onActivate,
}: {
  matches: readonly WorkspaceNoteMatch[];
  hasMore: boolean;
  status: string | undefined;
  query: string;
  highlightId: string | null;
  highlightInput: ActiveInput;
  onOpen: (ref: string) => void;
  onActivate: (rowId: string, source: ActivationSource) => void;
}) {
  return (
    <section aria-label="Notes" className="home-group" role="group">
      <h2 className="home-group-label">Notes</h2>
      <ul className="home-doc-list">
        {matches.map((match) => {
          const id = noteRowId(match);
          return (
            <HomeRow
              className="home-doc-row home-note-row"
              highlightId={highlightId}
              highlightInput={highlightInput}
              id={id}
              key={id}
              onActivate={onActivate}
            >
              <button
                aria-label={searchResultAccessibleName(match.result, query)}
                className="home-doc home-note remdo-interaction-surface"
                id={`home-doc-link-${id}`}
                onClick={() => onOpen(match.ref)}
                type="button"
              >
                <SearchResultLabel note={match.result.note} query={query} />
              </button>
              <SearchResultContext onSelectAncestor={(_event, ref) => onOpen(ref)} query={query} result={match.result} />
            </HomeRow>
          );
        })}
      </ul>
      {hasMore && <p className="home-search-empty">{truncationNotice(matches.length)}</p>}
      {status && <p className="home-search-empty" data-home-notes-status>{status}</p>}
    </section>
  );
}

function DocumentGroup({
  label,
  documents,
  highlightId,
  highlightInput,
  onSelect,
  onDelete,
  onRename,
  onShare,
  menuTargetId,
  onActivate,
}: {
  label: string;
  documents: readonly HomeEntry[];
  highlightId: string | null;
  highlightInput: ActiveInput;
  onSelect: (entry: HomeEntry) => void;
  onDelete: (note: HomeEntry, trigger: HTMLButtonElement | null) => void;
  onRename: (note: HomeEntry, trigger: HTMLButtonElement | null) => void;
  onShare: (note: HomeEntry, trigger: HTMLButtonElement | null) => void;
  menuTargetId: string | null;
  onActivate: (docId: string, source: ActivationSource) => void;
}) {
  return (
    <section aria-label={label} className="home-group" role="group">
      <h2 className="home-group-label">{label}</h2>
      <ul className="home-doc-list">
        {documents.map((note) => {
          const id = note.getId();
          const label = formatNavigationLabel(note.getText());
          const sharing = isWorkspaceEntry(note) ? note.getSharing() : null;
          const sharedByYou = sharing === 'shared-by-you';
          const sharedNote = sharedByYou ? 'Shared by you' : sharing === 'shared-with-you' ? 'Shared with you' : null;
          const sharedId = `home-doc-shared-${id}`;
          return (
            <HomeRow
              className="home-doc-row"
              highlightId={highlightId}
              highlightInput={highlightInput}
              id={id}
              key={id}
              menuTargetId={menuTargetId}
              onActivate={onActivate}
            >
              <DocumentMenu label={label} note={note} onDelete={onDelete} onRename={onRename} onShare={onShare} />
              <button
                aria-describedby={sharedNote ? sharedId : undefined}
                className="home-doc remdo-interaction-surface"
                data-home-document-ref={id}
                id={`home-doc-link-${id}`}
                onClick={() => onSelect(note)}
                type="button"
              >
                <span className="home-doc-label">{label}</span>
                {sharedNote && !sharedByYou && (
                  <span aria-hidden="true" className="home-doc-shared" title={sharedNote}>Shared</span>
                )}
              </button>
              {sharedNote && <span hidden id={sharedId}>{sharedNote}</span>}
              {sharedByYou && sharedNote && (
                <button
                  aria-label={`${sharedNote}, manage sharing for ${label}`}
                  className="home-doc-shared home-doc-shared-action remdo-interaction-surface"
                  onClick={(event) => onShare(note, event.currentTarget)}
                  title={sharedNote}
                  type="button"
                >
                  Shared
                </button>
              )}
            </HomeRow>
          );
        })}
      </ul>
    </section>
  );
}

export function HomeView({
  focusSearchRequested = false,
  onCreateDocument,
  onCreateWorkspace,
  onSelectDocument,
  onSelectWorkspace,
  onOpenNoteRef,
  onUploadDocument,
  sources,
  workspaces,
}: HomeViewProps) {
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const homeRef = useRef<HTMLElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const searchComposingRef = useRef(false);
  const arrivalFocusSettledRef = useRef(false);
  const listId = useId();
  const coarsePointer = useCoarsePointer();
  const { documentDialog, openDelete, openRename, openShare } = useDocumentDialogs(headingRef);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<{ id: string | null; input: ActiveInput | null }>({ id: null, input: null });
  const lastInputRef = useRef<LastInput>('keyboard');
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const groups = sources.map((source) => {
    const documents: HomeEntry[] = [...source.documents.getChildren()];
    if (workspaces && source.getLocal()) documents.push(...workspaces);
    return { source, documents, visibleDocuments: filterHomeDocuments(documents, query) };
  });
  const select = (entry: HomeEntry) => {
    if (isWorkspaceEntry(entry)) onSelectWorkspace?.(entry);
    else onSelectDocument(entry.getId());
  };
  const hasDocuments = groups.some(({ documents }) => documents.length > 0);
  const visibleDocuments = groups.flatMap((group) => group.visibleDocuments);
  const noteSearch = useWorkspaceNoteSearch(query, null, (workspaces?.length ?? 0) > 0);
  const noteMatches = noteSearch.matches;
  const notesStatus = NOTES_STATUS[noteSearch.status];
  const documentIds = visibleDocuments.map((note) => note.getId());
  const matchIds = [...documentIds, ...noteMatches.map(noteRowId)];
  const hasQuery = tokenizeQuery(query).length > 0;
  const activeRowId = active.id !== null && matchIds.includes(active.id) ? active.id : null;
  const chosenInput = activeRowId === null ? null : active.input;
  const highlightId = chosenInput === null ? hasQuery ? matchIds[0] ?? null : null : activeRowId;
  const highlightInput = chosenInput ?? 'keyboard';
  const menuDocumentIds = visibleDocuments
    .filter(hasDocumentActions)
    .map((note) => note.getId());
  const restingId = activeRowId !== null && menuDocumentIds.includes(activeRowId)
    ? activeRowId
    : menuDocumentIds[0] ?? null;
  const menuTargetId = highlightId ?? restingId;

  const dialogOpen = Boolean(documentDialog);
  const holdsActiveRow = () => dialogOpen || hasOpenMenu(homeRef.current);
  const choose = (docId: string, input: ActiveInput) => setActive((current) => (
    current.id === docId && current.input === input ? current : { id: docId, input }
  ));
  const rest = () => setActive((current) => current.input === null ? current : { ...current, input: null });
  const restPointer = () => setActive((current) => (
    current.input === 'pointer' && !holdsActiveRow() ? { ...current, input: null } : current
  ));
  const rowUnderPointer = () => {
    const point = pointerRef.current;
    if (!point) return null;
    for (const row of homeRef.current?.querySelectorAll<HTMLElement>('[data-home-row]') ?? []) {
      const { left, right, top, bottom } = row.getBoundingClientRect();
      if (point.x >= left && point.x < right && point.y >= top && point.y < bottom) return row.dataset.homeRow ?? null;
    }
    return null;
  };
  const activate = (docId: string, source: ActivationSource) => {
    const lastInput = source === 'focus' ? lastInputRef.current : source;
    if (lastInput === 'touch') return;
    let input: ActiveInput = lastInput;
    if (source === 'focus' && lastInput === 'pointer') {
      const underPointer = rowUnderPointer();
      if (underPointer !== docId) {
        if (docId === active.id) {
          if (holdsActiveRow()) return;
          if (underPointer) choose(underPointer, 'pointer');
          else restPointer();
          return;
        }
        input = 'keyboard';
      }
    }
    if ((active.id === docId && active.input === input) || holdsActiveRow()) return;
    if (source === 'focus') lastInputRef.current = input;
    choose(docId, input);
  };

  const trackPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch') return;
    const inList = event.target instanceof Node && event.currentTarget.contains(event.target);
    const docId = inList ? documentIdOf(event.target as Element) : undefined;
    if (docId) activate(docId, 'pointer');
    else restPointer();
  };

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  // The field is absent until the listing arrives, so arrival focus waits for it
  // and takes focus only while nothing else has claimed it.
  useEffect(() => {
    const search = searchRef.current;
    if (!search || arrivalFocusSettledRef.current) return;
    arrivalFocusSettledRef.current = true;
    const focusIsFree = document.activeElement === document.body || document.activeElement === headingRef.current;
    if (focusSearchRequested || (!coarsePointer && focusIsFree)) search.focus();
  }, [coarsePointer, focusSearchRequested, hasDocuments]);

  const focusSearch = useCallback(() => {
    searchRef.current?.focus();
    searchRef.current?.select();
  }, []);
  useDocumentSearchShortcut(hasDocuments ? focusSearch : null);

  const handleSearchChange = (event: ChangeEvent<HTMLInputElement>) => {
    setQuery(event.currentTarget.value);
    rest();
  };

  const moveHighlight = (delta: 1 | -1) => {
    if (matchIds.length === 0) return;
    const index = highlightId === null ? -1 : matchIds.indexOf(highlightId);
    if (index === -1 && delta === -1) return;
    choose(matchIds[Math.max(0, Math.min(matchIds.length - 1, index + delta))]!, 'keyboard');
  };

  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || searchComposingRef.current) return;
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      moveHighlight(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const highlighted = visibleDocuments.find((note) => note.getId() === highlightId);
      const highlightedNote = noteMatches.find((match) => noteRowId(match) === highlightId);
      if (highlighted) select(highlighted);
      else if (highlightedNote) onOpenNoteRef(highlightedNote.ref);
    } else if (event.key === 'Escape' && query !== '') {
      event.preventDefault();
      setQuery('');
      rest();
    }
  };

  const scrollHighlightIntoView = () => homeRef.current?.querySelector('[data-highlighted]')?.scrollIntoView({ block: 'nearest' });

  useEffect(() => {
    if (chosenInput === 'keyboard') scrollHighlightIntoView();
  }, [highlightId, chosenInput]);

  useEffect(() => {
    if (hasQuery) scrollHighlightIntoView();
  }, [hasQuery, query]);

  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (!MODIFIER_KEYS.has(event.key)) lastInputRef.current = 'keyboard';
    };
    // The document sees pointer events the list does not, such as those over an open menu.
    const pointer = (event: PointerEvent) => {
      if (event.pointerType === 'touch') {
        if (event.type === 'pointerdown') lastInputRef.current = 'touch';
        return;
      }
      lastInputRef.current = 'pointer';
      pointerRef.current = { x: event.clientX, y: event.clientY };
    };
    const pointerOut = (event: PointerEvent) => {
      if (!event.relatedTarget) pointerRef.current = null;
    };
    const wheel = () => { lastInputRef.current = 'pointer'; };
    document.addEventListener('keydown', keyboard, true);
    document.addEventListener('pointerdown', pointer, true);
    document.addEventListener('pointermove', pointer, true);
    document.addEventListener('pointerout', pointerOut, true);
    document.addEventListener('wheel', wheel, { capture: true, passive: true });
    return () => {
      document.removeEventListener('keydown', keyboard, true);
      document.removeEventListener('pointerdown', pointer, true);
      document.removeEventListener('pointermove', pointer, true);
      document.removeEventListener('pointerout', pointerOut, true);
      document.removeEventListener('wheel', wheel, { capture: true });
    };
  }, []);

  // Scrolling moves rows under a stationary pointer without a pointermove.
  useEffect(() => {
    if (dialogOpen) return;
    let frame = 0;
    const followPointer = () => {
      frame = 0;
      const point = pointerRef.current;
      if (!point || lastInputRef.current !== 'pointer' || hasOpenMenu(homeRef.current)) return;
      const docId = rowUnderPointer();
      if (docId) choose(docId, 'pointer');
      else setActive((current) => current.input === 'pointer' ? { ...current, input: null } : current);
    };
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && !event.target.contains(homeRef.current)) return;
      if (frame === 0) frame = requestAnimationFrame(followPointer);
    };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener('scroll', onScroll, { capture: true });
      cancelAnimationFrame(frame);
    };
  }, [dialogOpen]);

  const handleUploadInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = '';
    if (file) {
      onUploadDocument(file);
    }
  };

  return (
    <section aria-label="Home" className="document-home" data-testid="document-home" ref={homeRef}>
      <div className="home-header">
        <h1 className="document-home-title" ref={headingRef} tabIndex={-1}>Home</h1>
        <div className="home-actions">
          <button
            className="remdo-account-button"
            onClick={() => uploadInputRef.current?.click()}
            type="button"
          >
            Upload document
          </button>
          <button className="remdo-account-button" onClick={onCreateWorkspace} type="button">
            New workspace
          </button>
          <button
            className="remdo-account-button remdo-account-button-primary"
            onClick={onCreateDocument}
            type="button"
          >
            New document
          </button>
          <input
            accept="application/json,.json"
            aria-label="Upload document"
            className="home-upload-input"
            onChange={handleUploadInputChange}
            ref={uploadInputRef}
            type="file"
          />
        </div>
      </div>

      {hasDocuments && (
        <>
          <TextInput
            aria-activedescendant={highlightId === null ? undefined : `home-doc-link-${highlightId}`}
            aria-autocomplete="list"
            aria-controls={listId}
            aria-expanded
            aria-label="Search documents"
            className="home-search remdo-interaction-surface"
            leftSection={<IconSearch aria-hidden="true" size={16} />}
            onChange={handleSearchChange}
            onCompositionEnd={() => { searchComposingRef.current = false; }}
            onCompositionStart={() => { searchComposingRef.current = true; }}
            onKeyDown={handleSearchKeyDown}
            placeholder="Search documents"
            ref={searchRef}
            role="combobox"
            value={query}
          />
          <VisuallyHidden role="status">
            {hasQuery ? matchCount(documentIds.length, noteMatches.length) : ''}
          </VisuallyHidden>
        </>
      )}

      <div
        id={listId}
        onPointerLeave={restPointer}
        onPointerDown={trackPointer}
        onPointerMove={trackPointer}
      >
        {hasQuery && hasDocuments && matchIds.length === 0 && !notesStatus && (
          <p className="home-search-empty">No documents match</p>
        )}
        {groups.filter((group) => group.visibleDocuments.length > 0).map(({ source, visibleDocuments: documents }) => (
          <DocumentGroup
            highlightId={highlightId}
            highlightInput={highlightInput}
            key={source.getId()}
            label={source.getText()}
            documents={documents}
            onDelete={openDelete}
            onRename={openRename}
            onSelect={select}
            onShare={openShare}
            menuTargetId={menuTargetId}
            onActivate={activate}
          />
        ))}
        {(noteMatches.length > 0 || notesStatus) && (
          <NoteGroup
            hasMore={noteSearch.hasMore}
            highlightId={highlightId}
            highlightInput={highlightInput}
            matches={noteMatches}
            onActivate={activate}
            onOpen={onOpenNoteRef}
            query={query}
            status={notesStatus}
          />
        )}
      </div>

      {documentDialog}
    </section>
  );
}
