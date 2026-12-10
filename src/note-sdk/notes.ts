// The notes an account reaches, read and changed through note operations
// (docs/specs/outliner/note-operations.md), whichever adapter holds them.

/** A note's ID within its document, which the editor keys it by. */
export type NoteId = string;

/** A note's reference, as Read gives it and callers pass back unchanged (docs/specs/outliner/note-ids.md#ids-in-notebooks). */
export type NoteRef = string;

export type NoteKind = 'account' | 'notebook' | 'folder' | 'file' | 'document' | 'outlineNote' | 'body';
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

/** A note as Read gives it. */
export interface NoteRead {
  readonly ref: NoteRef;
  readonly kind: NoteKind;
  readonly text: string;
  readonly operations: readonly string[];
  /** The version of the file read; none for the account root, or for a read of the open document, which holds edits not yet saved. */
  readonly version?: string | null;
  readonly children?: readonly NoteRead[];
  readonly hasChildren?: boolean;
  readonly marker?: MarkerRead;
  readonly checked?: boolean;
  /** Whether an outline note is folded; only the open document gives it. */
  readonly folded?: boolean;
  readonly name?: string | null;
  readonly runs?: readonly unknown[];
  readonly blocks?: readonly (readonly unknown[])[];
  readonly content?: string;
  readonly contentEncoding?: 'utf8' | 'base64';
  readonly matched?: boolean;
  readonly moreMatches?: boolean;
  readonly outlineChildCount?: number;
}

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

export interface NoteOperation {
  readonly op: Exclude<OperationName, 'read'>;
  readonly target?: NoteRef;
  readonly parent?: NoteRef;
  readonly kind?: string;
  readonly text?: string;
  readonly content?: string;
  readonly contentEncoding?: 'utf8' | 'base64';
  readonly replacements?: ReadonlyArray<{ readonly old: string; readonly new: string }>;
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

/** A handle's result: its one operation's, and whether the call changed anything. */
export interface HandleResult extends OperationResult {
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

/** A note by its reference, offering the operations as calls of one operation. */
export interface NoteHandle {
  readonly ref: NoteRef;
  read: (options?: ReadOptions) => Promise<NoteRead>;
  /** Adds notes under this note: a Markdown fragment, or a notebook under the account root. */
  insert: (fields: Pick<NoteOperation, 'text' | 'kind' | 'content' | 'contentEncoding' | 'position' | 'sibling'>, options?: CallOptions) => Promise<HandleResult>;
  move: (fields: Pick<NoteOperation, 'parent' | 'position' | 'sibling' | 'through'>, options?: CallOptions) => Promise<HandleResult>;
  delete: (fields?: Pick<NoteOperation, 'withChildren'>, options?: CallOptions) => Promise<HandleResult>;
  setText: (fields: Pick<NoteOperation, 'text' | 'replacements'>, options?: CallOptions) => Promise<HandleResult>;
  setListType: (listType: ListType, options?: CallOptions) => Promise<HandleResult>;
  setChecked: (checked: boolean, options?: CallOptions) => Promise<HandleResult>;
  setContent: (fields: Pick<NoteOperation, 'content' | 'contentEncoding' | 'replacements'>, options?: CallOptions) => Promise<HandleResult>;
  ensureId: (options?: CallOptions) => Promise<HandleResult>;
}

/** The notes the account reaches, each call routed to the open document or the server. */
export interface Notes {
  read: (ref: NoteRef, options?: ReadOptions) => Promise<NoteRead>;
  /** Applies `operations` in order, all or none, within one source. */
  call: (operations: readonly NoteOperation[], options?: CallOptions) => Promise<CallResult>;
  note: (ref: NoteRef) => NoteHandle;
}

const REF_FIELDS = ['target', 'parent', 'sibling', 'through'] as const;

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

  const notes: Notes = {
    async read(ref, options = {}) {
      if (open?.holds(ref) && !options.content && options.query === undefined) return open.read(ref, options);
      const queriesOpen = ref === 'me' && options.query !== undefined && options.exclude !== open?.notebookId;
      await persisted(inOpenNotebook(ref) || (open !== null && queriesOpen));
      return server.read(ref, options);
    },
    async call(operations, options = {}) {
      const refs = operations.flatMap((operation) => REF_FIELDS.map((field) => operation[field]).filter((ref) => ref !== undefined));
      if (open !== null && refs.length > 0 && refs.every((ref) => open.holds(ref)) && !operations.some((operation) => SERVER_ONLY.has(operation.op))) {
        return open.call(operations, options);
      }
      await persisted(refs.some(inOpenNotebook));
      return server.call(operations, options);
    },
    note(ref) {
      const one = async (operation: Omit<NoteOperation, 'target' | 'parent'> & Partial<NoteOperation>, options?: CallOptions): Promise<HandleResult> => {
        const { results: [result], changes } = await notes.call([operation], options);
        return { ...result, changed: changes.length > 0 };
      };
      return {
        ref,
        read: (options) => notes.read(ref, options),
        insert: (fields, options) => one({ op: 'insert', parent: ref, ...fields }, options),
        move: (fields, options) => one({ op: 'move', target: ref, ...fields }, options),
        delete: (fields, options) => one({ op: 'delete', target: ref, ...fields }, options),
        setText: (fields, options) => one({ op: 'setText', target: ref, ...fields }, options),
        setListType: (listType, options) => one({ op: 'setListType', target: ref, listType }, options),
        setChecked: (checked, options) => one({ op: 'setChecked', target: ref, checked }, options),
        setContent: (fields, options) => one({ op: 'setContent', target: ref, ...fields }, options),
        ensureId: (options) => one({ op: 'ensureId', target: ref }, options),
      };
    },
  };
  return notes;
}
