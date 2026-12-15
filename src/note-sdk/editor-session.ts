import type { MarkerRead, NoteHandle, NoteId, Notes, OutlineNoteRead, ReadOptions } from './notes';

/** How a list's notes read: a check list when every one is a bullet with a checkbox, otherwise as their first note. */
export type NoteListType = 'bullet' | 'number' | 'check';

/** Immutable parent-owned child order and presentation. */
export interface ChildListSnapshot {
  readonly listType: NoteListType;
  readonly noteIds: readonly NoteId[];
}

/** Immutable note data from one coherent document revision. */
export interface EditorNoteSnapshot {
  readonly id: NoteId;
  readonly text: string;
  /** The note's body text, or null when it has none. Separate from `text`,
   *  which stays the note's own short label. */
  readonly body: string | null;
  readonly checked: boolean;
  readonly folded: boolean;
  readonly children: ChildListSnapshot | null;
}

/** A matching note plus its path (ancestors and self, self last). */
export interface SearchResult {
  note: EditorNoteSnapshot;
  childPreview: ChildPreview;
  path: readonly EditorNoteSnapshot[];
}

/** How a note's marker shows, as Read gives it; a body shows as a block. */
export interface NoteMarkerView extends Omit<MarkerRead, 'kind'> {
  readonly kind: MarkerRead['kind'] | 'block';
}

/** The first few direct children, each with its marker, plus the exact direct-child count. */
export interface ChildPreview {
  notes: readonly EditorNoteSnapshot[];
  markers: readonly NoteMarkerView[];
  totalCount: number;
}

export interface DocumentSearchResults {
  /** Matching notes in document order, capped at the requested limit. */
  flatResults: SearchResult[];
  /** True when at least one match exists beyond the returned results. */
  hasMore: boolean;
}

export interface DocumentSearchOptions {
  query: string;
  /** Maximum number of matching results to return. */
  limit: number;
  /** Maximum direct children to include in each result's preview. */
  childPreviewLimit: number;
}

/**
 * A note of the open document, which also folds, zooms and toggles as the editor does. These
 * refuse a body, and resolve without change when there is nothing to do.
 */
export interface EditorNoteHandle extends NoteHandle {
  /** Depth 1 (default) lists the referring notes in document order. Depth 0 only reports whether there are any. */
  readonly backlinks: {
    readonly read: (options?: Pick<ReadOptions, 'depth' | 'runs'>) => Promise<{
      readonly children?: readonly OutlineNoteRead[];
      readonly hasChildren?: boolean;
    }>;
  };
  /** Whether the viewer offers to fold or unfold the note, as `focus.canToggleFold` does for the focused note. */
  canToggleFold: () => boolean;
  /** Folds or unfolds the note's children; a note without children has nothing to fold. */
  setFolded: (folded: boolean) => Promise<void>;
  /** Checks the note and its descendants, or unchecks them when all already are. */
  toggleChecked: () => Promise<void>;
  /** Shows only the note and its descendants. */
  zoom: () => Promise<void>;
}

/**
 * RemDo's adapter-neutral API for one editor session. Framework transactions,
 * commands, storage keys, and observation mechanics stay behind its adapter.
 * Current capability reads need no subscription and return false when the source
 * is unavailable. Unexpected read failures propagate.
 */
export interface EditorSession {
  readonly documentId: string;
  /** The open document's notes by reference, as the editor shows them; any other note is refused. */
  readonly notes: Notes;
  /** The open document. */
  readonly document: NoteHandle;
  /** The open document's note `noteId`. */
  readonly note: (noteId: NoteId) => EditorNoteHandle;
  /** Notifies when the document's notes, or what the view lets them offer, may have changed. */
  readonly subscribe: (listener: () => void) => () => void;
  /** Notifies when action eligibility, source availability, or read failures may have changed. */
  readonly subscribeCapabilities: (listener: () => void) => () => void;

  /** Searches current committed data; rejects when the source cannot be read. */
  readonly search: (options: DocumentSearchOptions) => Promise<DocumentSearchResults>;
  readonly view: {
    zoomOut: () => void;
    /** Applies a level from 0 (unfold) through 9 within the current zoom boundary. */
    foldToLevel: (level: number) => void;
  };
  readonly focus: {
    canToggleFold: () => boolean;
    /** Resolves the current focus at execution and no-ops when folding is unavailable. */
    toggleFold: () => void;
  };
  readonly selection: {
    canDelete: () => boolean;
    /** Whether a structural selection's note range includes the note. */
    includes: (noteId: NoteId) => boolean;
    indent: () => void;
    outdent: () => void;
    moveUp: () => void;
    moveDown: () => void;
    toggleChecked: () => void;
    delete: () => void;
  };
  readonly history: {
    canUndo: () => boolean;
    canRedo: () => boolean;
    undo: () => void;
    redo: () => void;
  };
}
