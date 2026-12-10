import type { NoteHandle, NoteId, NoteRef, Notes, OpenDocument } from './notes';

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

/** How a note's marker shows: its kind, its number or heading level, and whether it has a checkbox. */
export interface NoteMarkerView {
  readonly kind: 'bullet' | 'number' | 'heading' | 'block';
  readonly number: number | null;
  readonly headingLevel: number | null;
  readonly checkbox: boolean;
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
 * A note reached through the editor. For an outline note of the open document it also folds and
 * zooms; for any other note these refuse. Each resolves without change when there is nothing to do.
 */
export interface EditorNoteHandle extends NoteHandle {
  /** Folds or unfolds the note's children; a note without children has nothing to fold. */
  setFolded: (folded: boolean) => Promise<void>;
  /** Shows only the note and its descendants. */
  zoom: () => Promise<void>;
}

export interface EditorNotes extends Notes {
  note: (ref: NoteRef) => EditorNoteHandle;
}

/**
 * RemDo's adapter-neutral API for one editor session. Framework transactions,
 * commands, storage keys, and observation mechanics stay behind its adapter.
 * Current capability reads need no subscription and return false when the source
 * is unavailable. Unexpected read failures propagate.
 */
export interface EditorSession {
  readonly documentId: string;
  /** The notes the account reaches: this document's as the editor shows them, the rest through the server. */
  readonly notes: EditorNotes;
  /** This document alone, as the editor shows it. */
  readonly document: OpenDocument;
  /** Notifies when the document's notes may have changed. */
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
    indent: () => void;
    outdent: () => void;
    moveUp: () => void;
    moveDown: () => void;
    /**
     * Without a target, toggles the current selection. With a note ID, toggles
     * the selected range when it contains that note, otherwise its subtree.
     */
    toggleChecked: (target?: { noteId: NoteId }) => void;
    delete: () => void;
  };
  readonly history: {
    canUndo: () => boolean;
    canRedo: () => boolean;
    undo: () => void;
    redo: () => void;
  };
}
