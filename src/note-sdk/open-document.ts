import type { AddressableNote, NoteId } from './notes';
import type { DocumentNote } from './documents';

/** How a list's notes read: all checkboxed, otherwise all numbered, otherwise bulleted. */
export type NoteListType = 'bullet' | 'number' | 'check';

/** A conversion of a note's children, per docs/specs/outliner/list-types.md#type-conversion. */
export type ChildConversion = 'bullet' | 'number' | 'check' | 'removeCheckboxes';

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

/** One note to insert, with its descendants. */
export interface NewNote {
  /** Plain single-line text. */
  readonly text: string;
  readonly checked?: boolean;
  /** Type of the list holding `children`; defaults to the type of the list containing this note. */
  readonly childListType?: NoteListType;
  readonly children?: readonly NewNote[];
}

/**
 * A live, stable-ID reference to one editor note in the open document.
 * Value reads throw NoteUnavailableError when the note or source is unavailable.
 * Capability reads return false in those states; unexpected read failures propagate.
 * Operations reject with IneligibleOperationError when they cannot apply.
 */
export interface OpenDocumentNote extends AddressableNote<'editor-note'> {
  /** The current editor parent, or the Content collection for a top-level note. */
  readonly getParent: () => OpenDocumentNote | DocumentNote['content'];
  /** References to the current direct children in order. */
  readonly getChildren: () => readonly OpenDocumentNote[];
  /** How the children read, or null when there are none. */
  readonly getChildListType: () => NoteListType | null;
  /** The conversions that would change the children, none for a leaf. */
  readonly getChildConversions: () => readonly ChildConversion[];
  /** Appends notes as the last children; resolves with their IDs in order. */
  readonly appendChildren: (notes: readonly NewNote[]) => Promise<NoteId[]>;
  /** Returns the current content text. */
  readonly getText: () => string;
  /** Returns the body's plain text, or null when the note has none. */
  readonly getBody: () => string | null;
  /** Returns the current stored fold state. */
  readonly getFolded: () => boolean;
  readonly getChecked: () => boolean;
  readonly canToggleFold: () => boolean;
  readonly canToggleChecked: () => boolean;
  readonly canSetChildListType: () => boolean;
  /** Resolves after the local fold update commits. */
  readonly toggleFold: () => Promise<void>;
  /** Toggles only this note's subtree, independently of selection. */
  readonly toggleChecked: () => Promise<void>;
  /** Converts only this note's children; rejects for a leaf. */
  readonly setChildListType: (listType: NoteListType) => Promise<void>;
  /** Converts only this note's children; rejects for a leaf. */
  readonly convertChildren: (conversion: ChildConversion) => Promise<void>;
  readonly zoom: () => void;
  /** Notifies when this note's exposed values, parent identity, children, eligibility, or readability may have changed. */
  readonly subscribe: (listener: () => void) => () => void;
}

/**
 * RemDo's adapter-neutral API for one open document. Framework transactions,
 * commands, storage keys, and observation mechanics stay behind its adapter.
 * Current capability reads need no subscription and return false when the source
 * is unavailable. Unexpected read failures propagate.
 */
export interface OpenDocument {
  readonly documentId: string;
  /** Notifies when action eligibility, source availability, or read failures may have changed. */
  readonly subscribeCapabilities: (listener: () => void) => () => void;

  /** Searches current committed data; rejects when the source cannot be read. */
  readonly search: (options: DocumentSearchOptions) => Promise<DocumentSearchResults>;
  /** The document note, with metadata and top-level editor children available to this host. */
  readonly root: DocumentNote;
  /** Returns a live reference without checking existence or creating a note. */
  readonly noteRef: (noteId: NoteId) => OpenDocumentNote;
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
