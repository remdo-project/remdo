import type { ListItemNode } from '@lexical/list';
import type { LexicalEditor } from 'lexical';
import {
  $getNodeByKey,
  CAN_REDO_COMMAND,
  CAN_UNDO_COMMAND,
  COMMAND_PRIORITY_LOW,
  REDO_COMMAND,
  UNDO_COMMAND,
  mergeRegister,
} from 'lexical';
import { useEffect, useMemo } from 'react';
import type { CallResult, EditorNoteHandle, EditorSession, NoteId, NoteOperation, NoteRead, NoteRef, NotesRoute } from '#note-sdk';
import { createNotes, NoteRefusal } from '#note-sdk';
import { $applyTree, sameJson } from '../../../headless/outline-tree/apply';
import { applyOperations, Refusal } from '../../../headless/outline-tree/operations';
import type { NoteOperation as TreeOperation, OperationResult as TreeResult } from '../../../headless/outline-tree/operations';
import { $readTree } from '../../../headless/outline-tree/read';
import { cacheIdOf, documentPath, documentRef, noteById, noteRef, readNotes, readOutlineNotes, withinNotebook } from '../../../headless/outline-tree/read-notes';
import type { Document } from '../../../headless/outline-tree/tree';
import {
  DELETE_SELECTED_NOTES_COMMAND,
  FOLD_VIEW_TO_LEVEL_COMMAND,
  INDENT_NOTES_COMMAND,
  OUTDENT_NOTES_COMMAND,
  REORDER_NOTES_DOWN_COMMAND,
  REORDER_NOTES_UP_COMMAND,
  SET_NOTE_CHECKED_COMMAND,
  SET_NOTE_FOLD_COMMAND,
  ZOOM_OUT_COMMAND,
  ZOOM_TO_NOTE_COMMAND,
} from '#client/editor/foundation/commands';
import { $backlinkIndex } from '#client/editor/features/links/backlinks';
import { $canOfferFold } from '#client/editor/features/folding/fold-offer';
import { $checkNotes } from '#client/editor/features/list-types/checked-operations';
import { $isNoteFolded, $setNoteFolded } from '#client/editor/outline/fold-state';
import { $getListItemByKey, isContentItem } from '#client/editor/outline/list-structure';
import { $resolveFocusNoteKey } from '#client/editor/outline/note-context';
import { $canDeleteFocusedOrSelectedNotes } from '#client/editor/outline/selection/delete-selection';
import { $findNoteById } from '#client/editor/outline/note-traversal';
import { $resolveStructuralItemsFromRange } from '#client/editor/outline/selection/range';
import { noteHasChildren } from '#client/editor/outline/selection/tree';
import { forEachContentItemInOutline } from '#client/editor/outline/list-traversal';
import { $requireContentItemNoteId, $requireRootContentList } from '#client/editor/outline/schema';
import { subscribeViewRoot } from '#client/editor/outline/view-root';
import { collectLexicalDocumentSearchResults } from './lexical-document-search';

interface LexicalEditorSessionSource {
  editor: LexicalEditor;
  docId: string;
  /** Where reads and calls go that the document can't apply itself. */
  server?: NotesRoute;
  /** Saves the document's edits not yet saved. */
  persist?: () => Promise<void>;
}

interface UseLexicalEditorSessionOptions extends LexicalEditorSessionSource {
  ready?: boolean;
}

export interface LexicalEditorSessionRuntime {
  editorSession: EditorSession;
  /** The route that reads and changes the open document, under the session's handles. */
  document: NotesRoute;
  start: () => () => void;
  setSourceReady: (ready: boolean) => void;
  dispose: () => void;
}

interface CapabilityValues {
  canToggleFold: boolean;
  canDelete: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

const REF_FIELDS = ['target', 'parent', 'sibling', 'through'] as const;
/** Operations the server applies to the saved file: Ensure ID needs the notebook's other IDs, Set content its file. */
const FILE_OPERATIONS = new Set<NoteOperation['op']>(['ensureId', 'setContent']);

/**
 * Whether the operation needs the saved file even to dry-run: the document as the editor shows it
 * answers the rest, but replacements match the file's own spelling.
 */
const needsFile = (operation: NoteOperation, dryRun: boolean) =>
  FILE_OPERATIONS.has(operation.op) && (!dryRun || operation.replacements !== undefined || operation.contentEncoding === 'base64');

const NO_SERVER: NotesRoute = {
  read: () => Promise.reject(new NoteRefusal('UNAVAILABLE', 'No server reads notes here.')),
  call: () => Promise.reject(new NoteRefusal('UNAVAILABLE', 'No server applies calls here.')),
};

/** A tree operation's result with its references as Read gives them. */
function shownResult(result: TreeResult, tree: Document, notebookId: string): CallResult['results'][number] {
  const shown = (ref: string | null) => (ref === null ? documentRef(tree, notebookId) : noteRef(notebookId, ref));
  return {
    ...(result.ref === undefined ? {} : { ref: shown(result.ref) }),
    ...(result.refs === undefined ? {} : { refs: result.refs.map(shown) }),
    ...(result.id === undefined ? {} : { id: result.id }),
  };
}

function capabilityValuesEqual(left: CapabilityValues | null, right: CapabilityValues | null): boolean {
  return left === right || (left !== null && right !== null
    && left.canToggleFold === right.canToggleFold
    && left.canDelete === right.canDelete
    && left.canUndo === right.canUndo
    && left.canRedo === right.canRedo);
}

export function createLexicalEditorSessionRuntime({
  editor,
  docId,
  server = NO_SERVER,
  persist = () => Promise.resolve(),
}: LexicalEditorSessionSource): LexicalEditorSessionRuntime {
  const documentListeners = new Set<() => void>();
  let documentDirty = false;
  const capabilityListeners = new Set<() => void>();
  let capabilityValues: CapabilityValues | null | undefined = null;
  let canUndo = false;
  let canRedo = false;
  let sourceReady = false;
  let capabilitiesDirty = false;
  let started = false;
  let disposed = false;
  let pending = false;
  let unregisterSource = () => {};
  let unregisterHistory = () => {};
  let historyObserved = false;

  const notify = (listeners: Set<() => void>) => {
    for (const listener of [...listeners]) {
      listener();
    }
  };

  const publishUnavailable = (forceDocument = false) => {
    capabilitiesDirty = false;
    documentDirty = false;
    const capabilitiesChanged = capabilityListeners.size > 0 && capabilityValues !== null;
    capabilityValues = null;
    if (capabilitiesChanged) {
      notify(capabilityListeners);
    }
    if (forceDocument) notify(documentListeners);
  };

  const $resolveFocusedNote = (): ListItemNode | null => {
    const focusKey = $resolveFocusNoteKey(editor);
    const focusNode = focusKey ? $getNodeByKey(focusKey) : null;
    return isContentItem(focusNode) ? focusNode : null;
  };

  const available = () => started && !disposed && sourceReady;
  const requireAvailable = () => {
    if (!available()) throw new NoteRefusal('UNAVAILABLE', 'The document is not available.');
  };
  const requireEditable = () => {
    if (!editor.isEditable()) throw new NoteRefusal('PERMISSION_DENIED', 'The notebook is read-only here.');
  };

  /** The note `ref` names in the tree: its cache ID, null for the document, or undefined for none. */
  const localOf = (tree: Document, ref: NoteRef): string | null | undefined => {
    const localId = withinNotebook(docId, ref);
    return typeof localId === 'string' ? cacheIdOf(tree, localId) : localId;
  };

  const readTree = <T>(read: (tree: Document) => T): T => editor.getEditorState().read(() => read($readTree()), { editor });

  // Reading a whole document addresses every note, so each lookup must not walk the outline.
  const $foldedNotes = (): Map<NoteId, boolean> => {
    const folded = new Map<NoteId, boolean>();
    forEachContentItemInOutline($requireRootContentList(), (item) => {
      const noteId = $requireContentItemNoteId(item);
      if (!folded.has(noteId)) folded.set(noteId, $isNoteFolded(item));
    });
    return folded;
  };

  const readOptions = (depth = 1, runs?: boolean) => {
    let folded: Map<NoteId, boolean> | undefined;
    const $foldedOf = (id: NoteId) => (folded ??= $foldedNotes()).get(id);
    return { depth, runs, viewing: !editor.isEditable(), folded: $foldedOf };
  };

  const readOutlineNote = <T>(noteId: NoteId, read: (tree: Document, cacheId: NoteId) => T): T => {
    requireAvailable();
    return readTree((tree) => {
      const note = noteById(tree, noteId);
      if (note === undefined) throw new NoteRefusal('NOT_FOUND', `ref: no note of the open document is ${noteRef(docId, noteId)}.`);
      if (note?.kind !== 'outline' || note.cacheId === null) throw new NoteRefusal('INVALID_ARGUMENT', `ref: ${noteRef(docId, noteId)} isn't an outline note.`);
      return read(tree, note.cacheId);
    });
  };

  const outlineNoteOf = (noteId: NoteId) => readOutlineNote(noteId, (_, cacheId) => cacheId);

  const editableNoteOf = (noteId: NoteId): NoteId => {
    const cacheId = outlineNoteOf(noteId);
    requireEditable();
    return cacheId;
  };

  const refused = (error: unknown): unknown => (error instanceof Refusal ? new NoteRefusal(error.code, error.message, error.index) : error);

  const writable = () => available() && editor.isEditable();

  const readCanFold = ($note: () => ListItemNode | null) => available() && editor.getEditorState().read(() => {
    const note = $note();
    return note !== null && $canOfferFold(editor, note);
  }, { editor });
  const readCanToggleFold = () => readCanFold($resolveFocusedNote);

  const readCanDelete = () => {
    if (!writable()) return false;
    return editor.getEditorState().read(() => $canDeleteFocusedOrSelectedNotes(editor), { editor });
  };

  const readIncludes = (noteId: NoteId) => {
    if (!available()) return false;
    return editor.getEditorState().read(() => {
      const range = editor.selection.get();
      return range?.kind === 'structural' && !!range.range &&
        $resolveStructuralItemsFromRange(range.range).some((item) => $requireContentItemNoteId(item) === noteId);
    }, { editor });
  };

  const readCanUndo = () => {
    if (!writable()) return false;
    return canUndo;
  };

  const readCanRedo = () => {
    if (!writable()) return false;
    return canRedo;
  };

  const readCapabilityObservation = (): CapabilityValues | null | undefined => {
    if (!available()) return null;
    try {
      return {
        canToggleFold: readCanToggleFold(),
        canDelete: readCanDelete(),
        canUndo: readCanUndo(),
        canRedo: readCanRedo(),
      };
    } catch {
      // Consumers reread to receive the original failure and can observe recovery.
      return undefined;
    }
  };

  const toggleFocusedFold = () => {
    if (!available()) {
      return;
    }
    let noteItemKey: string | null;
    try {
      noteItemKey = editor.read(() => {
        const note = $resolveFocusedNote();
        return note && $canOfferFold(editor, note) ? note.getKey() : null;
      });
    } catch {
      return;
    }
    if (noteItemKey) {
      editor.dispatchCommand(SET_NOTE_FOLD_COMMAND, { state: 'toggle', noteItemKey });
    }
  };

  const updateDocument = <T>(operation: () => T): Promise<T> => {
    return new Promise<T>((resolve, reject) => {
      let result: T;
      editor.update(() => {
        try {
          result = operation();
        } catch (error) {
          reject(error);
          // A refused call throws before changing anything, so nothing needs recovery.
          if (error instanceof NoteRefusal) return;
          // Preserve Lexical's recovery even when the host reports without rethrowing.
          throw error;
        }
      }, { onUpdate: () => resolve(result) });
    });
  };

  const requireInDocument = (ref: NoteRef, field: string, index: number | null = null) => {
    if (withinNotebook(docId, ref) === undefined) {
      throw new NoteRefusal('NOT_FOUND', `${field}: no note of the open document is ${ref}.`, index);
    }
  };
  // The open document's own checks hold here too, and its edits are saved before the server sees the file.
  const saveFile = async () => {
    try {
      await persist();
    } catch (error) {
      throw new NoteRefusal('UNAVAILABLE', 'The document could not be saved, so its file is behind it.', null, {}, { cause: error });
    }
  };

  const openDocument: NotesRoute = {
    read: async (ref, options): Promise<NoteRead> => {
      requireAvailable();
      if (options.content || options.query !== undefined) {
        requireInDocument(ref, 'ref');
        await saveFile();
        return server.read(ref, options);
      }
      const read = readTree((tree) => {
        const cacheId = localOf(tree, ref);
        if (cacheId === undefined) return null;
        return readNotes(tree, docId, cacheId, readOptions(options.depth, options.runs));
      });
      if (read === null) throw new NoteRefusal('NOT_FOUND', `ref: no note of the open document is ${ref}.`);
      return read;
    },
    call: async (operations, options): Promise<CallResult> => {
      requireAvailable();
      requireEditable();
      if (operations.some((operation) => needsFile(operation, options.dryRun === true))) {
        operations.forEach((operation, index) => {
          for (const field of REF_FIELDS) if (operation[field] !== undefined) requireInDocument(operation[field], field, index);
        });
        await saveFile();
        return server.call(operations, options);
      }
      if (options.expected !== undefined) {
        throw new NoteRefusal('INVALID_ARGUMENT', 'expected: the open document applies calls to its notes as they show, with no version to check.');
      }
      const local = (tree: Document) => operations.map((operation, index) => {
        const mapped: Record<string, unknown> = { ...operation };
        for (const field of REF_FIELDS) {
          const ref = operation[field];
          if (ref === undefined) continue;
          const cacheId = localOf(tree, ref);
          if (cacheId === undefined) throw new NoteRefusal('NOT_FOUND', `${field}: no note of the open document is ${ref}.`, index);
          mapped[field] = cacheId;
        }
        return mapped as unknown as TreeOperation;
      });
      const applied = (base: Document): [CallResult, Document] => {
        let tree: Document, results: TreeResult[];
        try {
          ({ tree, results } = applyOperations(base, local(base)));
        } catch (error) {
          throw refused(error);
        }
        return [{
          results: results.map((result) => shownResult(result, tree, docId)),
          changes: sameJson(tree, base) ? [] : [{ ref: documentRef(tree, docId), change: 'changed' }],
          revision: null,
          dryRun: options.dryRun === true,
        }, tree];
      };
      if (options.dryRun) return readTree((tree) => applied(tree)[0]);
      return updateDocument(() => {
        const base = $readTree();
        const [result, tree] = applied(base);
        if (result.changes.length > 0) $applyTree(tree, base);
        return result;
      });
    },
  };

  const refresh = (forceDocument = false) => {
    pending = false;
    if (!started || disposed) {
      return;
    }
    if (!sourceReady) {
      publishUnavailable(forceDocument);
      return;
    }

    let capabilitiesChanged = false;
    const documentChanged = forceDocument || documentDirty;
    documentDirty = false;
    if (capabilityListeners.size > 0 && capabilitiesDirty) {
      capabilitiesDirty = false;
      const next = readCapabilityObservation();
      capabilitiesChanged = capabilityValues === undefined || next === undefined
        || !capabilityValuesEqual(capabilityValues, next);
      capabilityValues = next;
    }

    // Refresh observations before invoking listeners, which may change the document.
    if (capabilitiesChanged) {
      notify(capabilityListeners);
    }
    if (documentChanged) notify(documentListeners);
  };

  const schedule = () => {
    if (!started || disposed || pending) {
      return;
    }
    pending = true;
    // Lexical update listeners still run inside its update guard. Publish at a
    // later checkpoint so an SDK listener can safely invoke another operation.
    queueMicrotask(() => {
      queueMicrotask(refresh);
    });
  };

  const observeHistory = () => {
    if (historyObserved) {
      return;
    }
    historyObserved = true;
    // TODO(deps): Lexical 0.49 deprecates CAN_UNDO/REDO_COMMAND for HistoryExtension's canUndo/canRedo
    // signals, but @lexical/react's CollaborationPlugin still reports Yjs undo availability only through these commands.
    // Probe: switch every CAN_UNDO/REDO_COMMAND user to the signals once CollaborationPlugin updates them.
    unregisterHistory = mergeRegister(
      editor.registerCommand(
        // eslint-disable-next-line ts/no-deprecated -- collaboration still dispatches it; tracked above.
        CAN_UNDO_COMMAND,
        (nextCanUndo) => {
          canUndo = nextCanUndo;
          if (capabilityListeners.size > 0) {
            capabilitiesDirty = true;
            schedule();
          }
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        // eslint-disable-next-line ts/no-deprecated -- collaboration still dispatches it; tracked above.
        CAN_REDO_COMMAND,
        (nextCanRedo) => {
          canRedo = nextCanRedo;
          if (capabilityListeners.size > 0) {
            capabilitiesDirty = true;
            schedule();
          }
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
    );
  };

  const stop = () => {
    if (!started) {
      return;
    }
    started = false;
    pending = false;
    unregisterSource();
    unregisterSource = () => {};
    publishUnavailable(true);
  };

  const dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    stop();
    unregisterHistory();
    unregisterHistory = () => {};
    capabilityListeners.clear();
    documentListeners.clear();
  };

  // A collaborator may remove the note between resolving its reference and the update.
  const $requireNote = (noteId: NoteId): ListItemNode => {
    const note = $findNoteById(noteId);
    if (!note) throw new NoteRefusal('NOT_FOUND', `ref: no note of the open document is ${noteRef(docId, noteId)}.`);
    return note;
  };

  const notes = createNotes(openDocument);
  const editorNote = (noteId: NoteId): EditorNoteHandle => {
    const ref = noteRef(docId, noteId);
    return {
      ...notes.note(ref),
      backlinks: {
        read: async ({ depth = 1, runs } = {}) => readOutlineNote(noteId, (tree, owner) => {
          const sources = $backlinkIndex(docId).incoming.get(owner) ?? [];
          if (depth <= 0) return { hasChildren: sources.length > 0 };
          if (!sources.length) return { children: [] };
          const ids = new Set(sources.map(key => $requireContentItemNoteId($getListItemByKey(key)!)));
          return { children: readOutlineNotes(tree, docId, ids, readOptions(depth - 1, runs)) };
        }),
      },
      canToggleFold: () => readCanFold(() => $findNoteById(noteId)),
      setFolded: async (folded) => {
        const cacheId = editableNoteOf(noteId);
        await updateDocument(() => {
          const note = $requireNote(cacheId);
          if (noteHasChildren(note) && $isNoteFolded(note) !== folded) $setNoteFolded(note, folded);
        });
      },
      toggleChecked: async () => {
        const cacheId = editableNoteOf(noteId);
        await updateDocument(() => {
          const note = $requireNote(cacheId);
          try {
            $checkNotes(editor, [note], 'toggle');
          } catch (error) {
            throw refused(error);
          }
        });
      },
      zoom: async () => {
        editor.dispatchCommand(ZOOM_TO_NOTE_COMMAND, { noteId: outlineNoteOf(noteId) });
      },
    };
  };

  const editorSession: EditorSession = {
    documentId: docId,
    search: async (options) => {
      if (!available()) {
        throw new Error('The document is not available for search.');
      }
      return collectLexicalDocumentSearchResults(editor, options);
    },
    subscribeCapabilities: (listener) => {
      if (disposed) return () => {};
      if (capabilityListeners.size === 0) {
        capabilityValues = readCapabilityObservation();
      }
      const registration = () => {
        if (capabilityListeners.has(registration)) listener();
      };
      capabilityListeners.add(registration);
      return () => {
        if (!capabilityListeners.delete(registration)) return;
        if (capabilityListeners.size === 0) {
          capabilitiesDirty = false;
          capabilityValues = null;
        }
      };
    },
    notes,
    document: notes.note(documentPath(docId)),
    note: editorNote,
    subscribe: (listener) => {
      if (disposed) return () => {};
      const registration = () => {
        if (documentListeners.has(registration)) listener();
      };
      documentListeners.add(registration);
      return () => {
        documentListeners.delete(registration);
      };
    },
    view: {
      zoomOut: () => {
        if (available()) editor.dispatchCommand(ZOOM_OUT_COMMAND, undefined);
      },
      foldToLevel: (level) => {
        if (writable()) editor.dispatchCommand(FOLD_VIEW_TO_LEVEL_COMMAND, { level });
      },
    },
    focus: {
      canToggleFold: readCanToggleFold,
      toggleFold: toggleFocusedFold,
    },
    selection: {
      canDelete: readCanDelete,
      includes: readIncludes,
      indent: () => {
        if (writable()) editor.dispatchCommand(INDENT_NOTES_COMMAND, undefined);
      },
      outdent: () => {
        if (writable()) editor.dispatchCommand(OUTDENT_NOTES_COMMAND, undefined);
      },
      moveUp: () => {
        if (writable()) editor.dispatchCommand(REORDER_NOTES_UP_COMMAND, undefined);
      },
      moveDown: () => {
        if (writable()) editor.dispatchCommand(REORDER_NOTES_DOWN_COMMAND, undefined);
      },
      toggleChecked: () => {
        if (writable()) editor.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle' });
      },
      delete: () => {
        if (writable()) editor.dispatchCommand(DELETE_SELECTED_NOTES_COMMAND, undefined);
      },
    },
    history: {
      canUndo: readCanUndo,
      canRedo: readCanRedo,
      undo: () => {
        if (writable()) editor.dispatchCommand(UNDO_COMMAND, undefined);
      },
      redo: () => {
        if (writable()) editor.dispatchCommand(REDO_COMMAND, undefined);
      },
    },
  };

  const start = () => {
    if (disposed) {
      return () => {};
    }
    if (started) {
      return stop;
    }
    started = true;
    observeHistory();

    unregisterSource = mergeRegister(
      editor.registerUpdateListener(({ dirtyElements, dirtyLeaves }) => {
        if ((dirtyElements.size > 0 || dirtyLeaves.size > 0) && documentListeners.size > 0) {
          documentDirty = true;
        }
        if (capabilityListeners.size > 0) {
          capabilitiesDirty = true;
        }
        if (capabilitiesDirty || documentDirty) {
          schedule();
        }
      }),
      // The zoom root and editability gate what a note offers without changing the document.
      subscribeViewRoot(editor, () => {
        capabilitiesDirty = capabilityListeners.size > 0;
        documentDirty = documentListeners.size > 0;
        schedule();
      }),
      editor.registerEditableListener(() => {
        capabilityValues = undefined;
        capabilitiesDirty = capabilityListeners.size > 0;
        documentDirty = documentListeners.size > 0;
        schedule();
      }),
    );

    capabilitiesDirty = capabilityListeners.size > 0;
    refresh(true);
    return stop;
  };

  const setSourceReady = (nextReady: boolean) => {
    if (disposed || sourceReady === nextReady) {
      return;
    }
    sourceReady = nextReady;
    if (!sourceReady) {
      publishUnavailable(true);
      return;
    }
    capabilitiesDirty = capabilityListeners.size > 0;
    documentDirty = documentListeners.size > 0;
    if (started) {
      schedule();
    }
  };

  return { dispose, editorSession, document: openDocument, setSourceReady, start };
}

export function useLexicalEditorSession({
  editor,
  docId,
  server,
  persist,
  ready: sourceReady = false,
}: UseLexicalEditorSessionOptions): EditorSession {
  const lifecycle = useMemo(
    () => ({
      generation: 0,
      runtime: createLexicalEditorSessionRuntime({ editor, docId, server, persist }),
    }),
    [docId, editor, server, persist],
  );
  const { runtime } = lifecycle;
  useEffect(() => {
    const generation = ++lifecycle.generation;
    const stop = runtime.start();
    return () => {
      stop();
      queueMicrotask(() => {
        // React may replay an effect immediately in development. Dispose only
        // if no later setup reclaimed this memoized runtime.
        if (lifecycle.generation === generation) {
          runtime.dispose();
        }
      });
    };
  }, [lifecycle, runtime]);
  useEffect(() => runtime.setSourceReady(sourceReady), [runtime, sourceReady]);
  return runtime.editorSession;
}
