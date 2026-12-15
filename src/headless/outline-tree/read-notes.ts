// Read (docs/specs/outliner/note-operations.md) of a document's notes from its outline tree, as
// backend/notebooks/source.py reads them from its file. tests/fixtures/note-read/cases.yaml
// pins the two.

import { textOf } from '../text-format/write';
import { isChecked } from './runs';
import type { Document, OutlineNote, Run, TreeNote } from './tree';

export const README = 'README.md';

export interface MarkerView {
  kind: 'bullet' | 'number' | 'heading';
  number: number | null;
  headingLevel: number | null;
  checkbox: boolean;
}

interface ReadBase {
  ref: string;
  text: string;
  operations: string[];
}

export interface DocumentRead extends ReadBase {
  kind: 'document';
  children?: TextNoteRead[];
}

export interface OutlineNoteRead extends ReadBase {
  kind: 'outlineNote';
  marker: MarkerView;
  checked: boolean;
  folded?: boolean;
  name?: string | null;
  runs?: Run[];
  children?: TextNoteRead[];
  hasChildren?: boolean;
}

export interface BodyRead extends ReadBase {
  kind: 'body';
  blocks?: Run[][];
  children?: [];
  hasChildren?: boolean;
}

export type TextNoteRead = OutlineNoteRead | BodyRead;

const OPERATIONS = {
  document: ['read', 'insert', 'setListType', 'setContent', 'ensureId'],
  outlineNote: ['read', 'insert', 'move', 'delete', 'setText', 'setListType', 'setChecked', 'ensureId'],
  body: ['read', 'move', 'delete', 'setText'],
};

export interface ReadOptions {
  depth: number;
  runs?: boolean;
  /** A reader who can only view is offered only Read. */
  viewing?: boolean;
  /** Whether the outline note holding a cache ID is folded, where the reader knows. */
  folded?: (cacheId: string) => boolean | undefined;
}

/**
 * Read of the document of notebook `notebookId`, or of its note whose cache ID is `cacheId`,
 * with its descendants to `depth`. Null when no note holds that cache ID.
 */
export function readNotes(tree: Document, notebookId: string, cacheId: string | null, options: ReadOptions): DocumentRead | TextNoteRead | null {
  const reader = new Reader(tree, notebookId, options);
  if (cacheId === null) return reader.document(options.depth);
  const note = reader.notes.find((candidate) => candidate.cacheId === cacheId);
  return note ? reader.note(note, options.depth) : null;
}

/** Read the selected outline notes in document order, sharing marker and ID resolution across the whole selection. */
export function readOutlineNotes(tree: Document, notebookId: string, cacheIds: ReadonlySet<string>, options: ReadOptions): OutlineNoteRead[] {
  const reader = new Reader(tree, notebookId, options);
  const selected: OutlineNoteRead[] = [];
  for (const note of reader.notes) {
    if (note.cacheId === null || !cacheIds.has(note.cacheId)) continue;
    const read = reader.note(note, options.depth);
    if (read.kind === 'outlineNote') selected.push(read);
  }
  return selected;
}

/** The reference to notebook `notebookId`'s note by its ID, or else its cache ID. */
export const noteRef = (notebookId: string, localId: string): string => `${notebookId}_${localId}`;

/** The reference to notebook `notebookId`'s document by its path. */
export const documentPath = (notebookId: string): string => `${notebookId}/${README}`;

/** What `ref` names in notebook `notebookId`: null for its document by path, a note's local ID, or undefined for neither. */
export function withinNotebook(notebookId: string, ref: string): string | null | undefined {
  if (ref === documentPath(notebookId)) return null;
  return ref.startsWith(`${notebookId}_`) ? ref.slice(notebookId.length + 1) : undefined;
}

/** The document's reference: by its ID when no note shares it, otherwise by its path. */
export function documentRef(tree: Document, notebookId: string): string {
  return readNotes(tree, notebookId, null, { depth: 1 })!.ref;
}

/**
 * The cache ID of the note a reference `<notebookId>_<x>` names, null for the document, or
 * undefined for none: the note whose ID no other note shares, or else the note holding `x` as its
 * cache ID, as the document holds its own ID.
 */
export function cacheIdOf(tree: Document, x: string): string | null | undefined {
  const note = noteById(tree, x);
  return note === null ? null : note?.cacheId;
}

/** Resolve a local ID as for cacheIdOf, retaining the note's kind. */
export function noteById(tree: Document, x: string): TreeNote | null | undefined {
  if (tree.id === x) return null;
  const notes = inTree(tree.children);
  const holders = notes.filter((note) => note.kind === 'outline' && note.id === x);
  if (holders.length === 1) return holders[0];
  return notes.find((note) => note.cacheId === x);
}

function inTree(notes: readonly TreeNote[]): TreeNote[] {
  return notes.flatMap((note) => [note, ...(note.kind === 'outline' ? inTree(note.children) : [])]);
}

class Reader {
  readonly notes: TreeNote[];
  private readonly markers = new Map<OutlineNote, MarkerView>();
  private readonly idCounts = new Map<string, number>();

  constructor(private readonly tree: Document, private readonly notebookId: string, private readonly options: ReadOptions) {
    this.notes = inTree(tree.children);
    this.markMarkers(tree.children);
    for (const id of [tree.id, ...this.notes.map((note) => (note.kind === 'outline' ? note.id : null))]) {
      if (id !== null) this.idCounts.set(id, (this.idCounts.get(id) ?? 0) + 1);
    }
  }

  document(depth: number): DocumentRead {
    const ownId = this.ownId(this.tree.id);
    const node: DocumentRead = {
      ref: ownId !== null && depth > 0 ? noteRef(this.notebookId, ownId) : documentPath(this.notebookId),
      kind: 'document',
      text: README.slice(0, -'.md'.length),
      operations: this.offered('document'),
    };
    if (depth > 0) node.children = this.tree.children.map((child) => this.note(child, depth - 1));
    return node;
  }

  note(note: TreeNote, depth: number): TextNoteRead {
    const ownId = note.kind === 'outline' ? this.ownId(note.id) : null;
    const base = { ref: noteRef(this.notebookId, ownId ?? note.cacheId!), text: textOf(note) };
    if (note.kind === 'body') {
      const node: BodyRead = { ...base, kind: 'body', operations: this.offered('body') };
      if (this.options.runs) node.blocks = note.blocks;
      if (depth > 0) node.children = [];
      else node.hasChildren = false;
      return node;
    }
    const node: OutlineNoteRead = {
      ...base,
      kind: 'outlineNote',
      operations: this.offered('outlineNote'),
      marker: this.markers.get(note)!,
      checked: isChecked(note),
    };
    const folded = note.cacheId === null ? undefined : this.options.folded?.(note.cacheId);
    if (folded !== undefined) node.folded = folded;
    if (this.options.runs) Object.assign(node, { name: note.name, runs: note.runs });
    if (depth > 0) node.children = note.children.map((child) => this.note(child, depth - 1));
    else node.hasChildren = note.children.length > 0;
    return node;
  }

  private ownId(id: string | null): string | null {
    return id !== null && this.idCounts.get(id) === 1 ? id : null;
  }

  private offered(kind: keyof typeof OPERATIONS): string[] {
    return this.options.viewing ? ['read'] : [...OPERATIONS[kind]];
  }

  private markMarkers(notes: readonly TreeNote[]) {
    let previous: number | null = null;
    for (const note of notes) {
      if (note.kind !== 'outline') {
        previous = null;
        continue;
      }
      const { marker } = note;
      const number: number | null = marker.kind === 'number' ? (marker.start ?? (previous ?? 0) + 1) : null;
      previous = number;
      this.markers.set(note, {
        kind: marker.kind,
        number,
        headingLevel: marker.kind === 'heading' ? marker.level : null,
        checkbox: note.checkbox !== null,
      });
      this.markMarkers(note.children);
    }
  }
}
