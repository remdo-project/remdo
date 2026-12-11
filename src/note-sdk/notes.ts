// The notes an account reaches, read and changed through note operations
// (docs/specs/outliner/note-operations.md), whichever adapter holds them.

/** A note's ID within its document, which the editor keys it by. */
export type NoteId = string;

/** A note's reference, as Read gives it and callers pass back unchanged (docs/specs/outliner/note-ids.md#ids-in-notebooks). */
export type NoteRef = string;

export type OperationName = 'read' | 'insert' | 'move' | 'delete' | 'setText' | 'setListType' | 'setChecked' | 'setContent' | 'ensureId';
export type ListType = 'bullet' | 'number' | 'check' | 'heading';
export type Position = 'first' | 'last' | 'before' | 'after';

/** How an outline note's marker shows: its kind, its number or heading level, and whether it has a checkbox. */
export interface MarkerRead {
  readonly kind: 'bullet' | 'number' | 'heading';
  readonly number: number | null;
  readonly headingLevel: number | null;
  readonly checkbox: boolean;
}

interface ReadBase {
  readonly ref: NoteRef;
  readonly text: string;
  readonly operations: readonly string[];
  /** The version of the file read; none for the account root, or for a read of the open document, which holds edits not yet saved. */
  readonly version?: string | null;
  /** Present to the depth read. */
  readonly children?: readonly NoteRead[];
  readonly hasChildren?: boolean;
}

/** A container lists its children by name; a query's read says whether it holds more matches. */
interface ContainerRead extends ReadBase {
  readonly moreMatches?: boolean;
}

export interface AccountRead extends ContainerRead { readonly kind: 'account' }
export interface NotebookRead extends ContainerRead { readonly kind: 'notebook' }
export interface FolderRead extends ContainerRead { readonly kind: 'folder' }

export interface FileRead extends ReadBase {
  readonly kind: 'file';
  readonly content?: string;
  readonly contentEncoding?: 'utf8' | 'base64';
}

export interface DocumentRead extends ContainerRead {
  readonly kind: 'document';
  readonly content?: string;
  readonly contentEncoding?: 'utf8' | 'base64';
  readonly outlineChildCount?: number;
}

export interface OutlineNoteRead extends ReadBase {
  readonly kind: 'outlineNote';
  readonly marker: MarkerRead;
  readonly checked: boolean;
  /** Whether it is folded; only the open document gives it. */
  readonly folded?: boolean;
  readonly name?: string | null;
  readonly runs?: readonly unknown[];
  /** In a query's read, whether the note itself matched rather than only leading to a match. */
  readonly matched?: boolean;
  readonly outlineChildCount?: number;
}

export interface BodyRead extends ReadBase {
  readonly kind: 'body';
  readonly blocks?: readonly (readonly unknown[])[];
}

/** A note as Read gives it, with the fields its kind has. */
export type NoteRead = AccountRead | NotebookRead | FolderRead | FileRead | DocumentRead | OutlineNoteRead | BodyRead;

export interface ReadOptions {
  depth?: number;
  content?: boolean;
  runs?: boolean;
  query?: string;
  exclude?: string;
  limit?: number;
  childLimit?: number;
  signal?: AbortSignal;
}

type Replacements = ReadonlyArray<{ readonly old: string; readonly new: string }>;

export interface NoteOperation {
  readonly op: Exclude<OperationName, 'read'>;
  readonly target?: NoteRef;
  readonly parent?: NoteRef;
  readonly kind?: string;
  readonly text?: string;
  readonly content?: string;
  readonly contentEncoding?: 'utf8' | 'base64';
  readonly replacements?: Replacements;
  readonly withChildren?: boolean;
  readonly position?: Position;
  readonly sibling?: NoteRef;
  readonly through?: NoteRef;
  readonly listType?: ListType;
  readonly checked?: boolean;
}

export interface CallOptions {
  /** The version of each file the call changes, as the store requires. */
  readonly expected?: Readonly<Record<NoteRef, string | null>>;
  readonly dryRun?: boolean;
  readonly signal?: AbortSignal;
}

export interface OperationResult {
  readonly ref?: NoteRef;
  readonly refs?: readonly NoteRef[];
  readonly id?: string;
  readonly kind?: string;
}

/** What a handle's call says: whether it changed anything, with what its operation gives, if anything. */
export interface HandleResult {
  readonly changed: boolean;
}

export interface CallResult {
  readonly results: readonly OperationResult[];
  readonly changes: ReadonlyArray<{ readonly ref: NoteRef; readonly change: 'added' | 'changed' | 'deleted' | 'renamed'; readonly version?: string | null; readonly text?: string; readonly diff?: string }>;
  readonly revision: string | null;
  readonly dryRun: boolean;
}

export type RefusalCode = 'INVALID_ARGUMENT' | 'NOT_FOUND' | 'PERMISSION_DENIED' | 'FAILED_PRECONDITION' | 'UNAVAILABLE';

/** A refused Read or call: why, which operation failed, and the current versions of the files involved. */
export class NoteRefusal extends Error {
  constructor(
    readonly code: RefusalCode,
    message: string,
    readonly index: number | null = null,
    readonly versions: Readonly<Record<NoteRef, string | null>> = {},
  ) {
    super(message);
    this.name = 'NoteRefusal';
  }
}

/** What reads notes and applies calls to them. */
export interface NotesRoute {
  read: (ref: NoteRef, options: ReadOptions) => Promise<NoteRead>;
  call: (operations: readonly NoteOperation[], options: CallOptions) => Promise<CallResult>;
}

/** The document open in the editor, which reads and applies calls to its notes as they show, unsaved edits included. */
export interface OpenDocument extends NotesRoute {
  readonly notebookId: string;
  /** Whether `ref` names the document or a note of it, which it reads and refuses as missing itself. */
  holds: (ref: NoteRef) => boolean;
  /** Saves the edits not yet saved, so the notebook's file holds them. */
  persist: () => Promise<void>;
}

/** Where a note goes among its new siblings: first or last (the default), or beside a sibling. */
export type Placement =
  | { readonly position?: 'first' | 'last'; readonly sibling?: never }
  | { readonly position: 'before' | 'after'; readonly sibling: NoteRef };

/** One outline note by its text, on one line; or a notebook, folder or file by its name, perhaps with content. */
export type InsertFields =
  | Placement & { readonly text: string; readonly kind?: never; readonly content?: never; readonly contentEncoding?: never }
  | {
    readonly text: string;
    readonly kind: 'notebook' | 'folder' | 'file';
    readonly content?: string;
    readonly contentEncoding?: 'utf8' | 'base64';
    readonly position?: never;
    readonly sibling?: never;
  };

/** A note by its reference, offering the operations as calls of one operation. */
export interface NoteHandle {
  readonly ref: NoteRef;
  read: (options?: ReadOptions) => Promise<NoteRead>;
  /** Adds a note under this note, giving its reference; a dry run's names no note. */
  insert: (fields: InsertFields, options?: CallOptions) => Promise<HandleResult & { readonly ref: NoteRef }>;
  /**
   * Puts this note under `parent`, with its later siblings up to `through`, if given. Gives the
   * moved note's reference: a body joining the one before it is that body.
   */
  move: (
    fields: Placement & { readonly parent: NoteRef; readonly through?: NoteRef },
    options?: CallOptions,
  ) => Promise<HandleResult & { readonly ref: NoteRef }>;
  delete: (fields?: { readonly withChildren?: boolean }, options?: CallOptions) => Promise<HandleResult>;
  setText: (
    fields: { readonly text: string; readonly replacements?: never } | { readonly replacements: Replacements; readonly text?: never },
    options?: CallOptions,
  ) => Promise<HandleResult>;
  setListType: (listType: ListType, options?: CallOptions) => Promise<HandleResult>;
  setChecked: (checked: boolean, options?: CallOptions) => Promise<HandleResult>;
  setContent: (
    fields:
      | { readonly content: string; readonly contentEncoding?: 'utf8' | 'base64'; readonly replacements?: never }
      | { readonly replacements: Replacements; readonly content?: never; readonly contentEncoding?: never },
    options?: CallOptions,
  ) => Promise<HandleResult>;
  ensureId: (options?: CallOptions) => Promise<HandleResult & { readonly id: string }>;
}

/** The notes the account reaches, each call routed to the open document or the server. */
export interface Notes {
  read: (ref: NoteRef, options?: ReadOptions) => Promise<NoteRead>;
  note: (ref: NoteRef) => NoteHandle;
}

/** The fields of an operation that hold references. */
export const REF_FIELDS = ['target', 'parent', 'sibling', 'through'] as const;

/** `fields` without those left undefined, which an operation would read as given. */
const given = <T extends object>(fields: T): Partial<T> =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<T>;

/** Operations only the server applies: Ensure ID needs the notebook's other IDs, Set content its file. */
const SERVER_ONLY = new Set<NoteOperation['op']>(['ensureId', 'setContent']);

/**
 * Notes routed to `open`, the document open in the editor, for reads and calls on its notes it can
 * apply, and to `server` for the rest, which first sees the open document's edits saved.
 */
export function createNotes(server: NotesRoute, open: OpenDocument | null = null): Notes {
  const inOpenNotebook = (ref: NoteRef) =>
    open !== null && (ref === open.notebookId || ref.startsWith(`${open.notebookId}_`) || ref.startsWith(`${open.notebookId}/`));
  const persisted = async (touchesOpen: boolean) => {
    if (touchesOpen) await open!.persist();
  };

  const called = async (operation: NoteOperation, options: CallOptions = {}): Promise<[OperationResult, HandleResult]> => {
    const refs = REF_FIELDS.map((field) => operation[field]).filter((ref) => ref !== undefined);
    const route = open !== null && refs.length > 0 && refs.every((ref) => open.holds(ref)) && !SERVER_ONLY.has(operation.op) ? open : null;
    if (route === null) await persisted(refs.some(inOpenNotebook));
    const { results: [result], changes } = await (route ?? server).call([operation], options);
    return [result!, { changed: changes.length > 0 }];
  };
  const call = async (operation: NoteOperation, options?: CallOptions): Promise<HandleResult> => (await called(operation, options))[1];
  const placing = async (operation: NoteOperation, options?: CallOptions) => {
    const [{ ref }, result] = await called(operation, options);
    return { ...result, ref: ref as NoteRef };
  };

  const notes: Notes = {
    async read(ref, options = {}) {
      if (open?.holds(ref) && !options.content && options.query === undefined) return open.read(ref, options);
      const queriesOpen = ref === 'me' && options.query !== undefined && options.exclude !== open?.notebookId;
      await persisted(inOpenNotebook(ref) || (open !== null && queriesOpen));
      return server.read(ref, options);
    },
    note(ref) {
      return {
        ref,
        read: (options) => notes.read(ref, options),
        insert: ({ text, kind, content, contentEncoding, position, sibling }, options) =>
          placing({ op: 'insert', parent: ref, ...given({ text, kind, content, contentEncoding, position, sibling }) }, options),
        move: ({ parent, position, sibling, through }, options) =>
          placing({ op: 'move', target: ref, parent, ...given({ position, sibling, through }) }, options),
        delete: ({ withChildren } = {}, options) => call({ op: 'delete', target: ref, ...given({ withChildren }) }, options),
        setText: ({ text, replacements }, options) => call({ op: 'setText', target: ref, ...given({ text, replacements }) }, options),
        setListType: (listType, options) => call({ op: 'setListType', target: ref, listType }, options),
        setChecked: (checked, options) => call({ op: 'setChecked', target: ref, checked }, options),
        setContent: ({ content, contentEncoding, replacements }, options) =>
          call({ op: 'setContent', target: ref, ...given({ content, contentEncoding, replacements }) }, options),
        ensureId: async (options) => {
          const [{ id }, result] = await called({ op: 'ensureId', target: ref }, options);
          return { ...result, id: id as string };
        },
      };
    },
  };
  return notes;
}
