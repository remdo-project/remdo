import type { ListItemNode } from '@lexical/list';
import { $getNoteChecked } from '#client/editor/outline/note-state';
import { $isListItemNode } from '@lexical/list';
import type { EditorState, LexicalEditor, NodeKey } from 'lexical';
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
import type {
  EditorSession,
  NewNote,
  NoteId,
  EditorNote,
  NoteListType,
} from '#note-sdk';
import { IneligibleOperationError, NoteUnavailableError } from '#note-sdk';
import { createDocumentNote } from '../../../note-sdk/create-document-note';
import { createNoteAs } from '../../../note-sdk/handle-utils';
import { $setNotesChecked, checkedTree } from '#client/editor/features/list-types/checked-operations';
import { $getListTypeOfList, $getNestedListType } from '#client/editor/outline/placement';
import { $applyNoteOperations, applies, applyOperations, Refusal, Unchanged } from '../../../headless/outline-tree/operations';
import { $readNote } from '../../../headless/outline-tree/read';
import type { Document, OutlineNote, TreeNote } from '../../../headless/outline-tree/tree';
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
import { $canOfferFold } from '#client/editor/features/folding/fold-offer';
import { $isNoteFolded, $setNoteFolded } from '#client/editor/outline/fold-state';
import { $getOrCreateChildList, isContentItem } from '#client/editor/outline/list-structure';
import { $resolveFocusNoteKey } from '#client/editor/outline/note-context';
import { $canDeleteFocusedOrSelectedNotes } from '#client/editor/outline/selection/delete-selection';
import { getNoteOwnText } from '#client/editor/outline/selection/note-body';
import { getNoteBodyText } from '#client/editor/outline/selection/body-region';
import { $findNoteById } from '#client/editor/outline/note-traversal';
import { getNestedList, getParentContentItem, isWithinBoundary, noteHasChildren } from '#client/editor/outline/selection/tree';
import { forEachContentItemInOutline } from '#client/editor/outline/list-traversal';
import { $getChildNoteIds, $getDocumentPlaceholder, $requireContentItemNoteId, $requireRootContentList } from '#client/editor/outline/schema';
import { $resolveViewRoot, subscribeViewRoot } from '#client/editor/outline/view-root';
import { collectLexicalDocumentSearchResults } from './lexical-document-search';
import { $appendNewNotes, hasLineBreak } from './lexical-note-insertion';

interface LexicalEditorSessionSource {
  editor: LexicalEditor;
  docId: string;
}

interface UseLexicalEditorSessionOptions extends LexicalEditorSessionSource {
  ready?: boolean;
}

interface AddressedNoteValues {
  parentId: NoteId | null;
  folded: boolean;
  text: string;
  body: string | null;
  checked: boolean;
  canToggleChecked: boolean;
  childListType: NoteListType | null;
  childListTypeChanges: readonly NoteListType[];
  childIds: readonly NoteId[];
}

interface AddressedNoteObservation {
  listeners: Set<() => void>;
  values: AddressedNoteValues | null | undefined;
}

interface RootValues {
  childListType: NoteListType;
  childIds: readonly NoteId[];
}

export interface LexicalEditorSessionRuntime {
  editorSession: EditorSession;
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

/** The note and its descendants under its ancestors, which decide what changing it alone can do. */
function $branchOf(note: ListItemNode): Document {
  let branch: TreeNote = $readNote(note);
  for (let parent = getParentContentItem(note); parent; parent = getParentContentItem(parent)) {
    branch = { ...($readNote(parent, { children: false }) as OutlineNote), children: [branch] };
  }
  return { id: null, children: [branch] };
}

/** Run a note operation for the SDK: one that would change nothing is done, and a Refusal is ineligible. */
function $asNoteOperation(change: () => void): void {
  try {
    change();
  } catch (error) {
    if (error instanceof Unchanged) return;
    throw error instanceof Refusal ? new IneligibleOperationError(error.message) : error;
  }
}

/** The list types setting a note's children to would apply: none for a leaf, or what the text format can't hold. */
function $childListTypeChanges(note: ListItemNode, document = $branchOf(note)): NoteListType[] {
  const target = $requireContentItemNoteId(note);
  return (['bullet', 'number', 'check'] as const).filter((listType) =>
    applies(() => applyOperations(document, [{ op: 'setListType', target, listType }])));
}

function $canToggleChecked(note: ListItemNode, document = $branchOf(note)): boolean {
  return applies(() => checkedTree(document, [$requireContentItemNoteId(note)], 'toggle'));
}

function capabilityValuesEqual(left: CapabilityValues | null, right: CapabilityValues | null): boolean {
  return left === right || (left !== null && right !== null
    && left.canToggleFold === right.canToggleFold
    && left.canDelete === right.canDelete
    && left.canUndo === right.canUndo
    && left.canRedo === right.canRedo);
}

function sameIds(left: readonly NoteId[], right: readonly NoteId[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function addressedNoteValuesEqual(
  left: AddressedNoteValues | null,
  right: AddressedNoteValues | null,
): boolean {
  return left === right
    || (left !== null
      && right !== null
      && left.parentId === right.parentId
      && left.folded === right.folded
      && left.checked === right.checked
      && left.canToggleChecked === right.canToggleChecked
      && left.childListType === right.childListType
      && left.childListTypeChanges.join() === right.childListTypeChanges.join()
      && sameIds(left.childIds, right.childIds)
      && left.text === right.text
      && left.body === right.body);
}

export function createLexicalEditorSessionRuntime({
  editor,
  docId,
}: LexicalEditorSessionSource): LexicalEditorSessionRuntime {
  const documentLifetime = new AbortController();
  const rootListeners = new Set<() => void>();
  let rootValues: RootValues | null | undefined = null;
  let rootDirty = false;
  const capabilityListeners = new Set<() => void>();
  const addressedNotes = new Map<NoteId, AddressedNoteObservation>();
  let capabilityValues: CapabilityValues | null | undefined = null;
  let canUndo = false;
  let canRedo = false;
  let sourceReady = false;
  let capabilitiesDirty = false;
  let addressedNotesDirty = false;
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

  const publishUnavailable = (forceRoot = false) => {
    capabilitiesDirty = false;
    addressedNotesDirty = false;
    rootDirty = false;
    const rootChanged = rootListeners.size > 0 && (forceRoot || rootValues !== null);
    rootValues = null;
    const addressedListeners = new Set<() => void>();
    for (const observation of addressedNotes.values()) {
      if (observation.values !== null) {
        observation.values = null;
        for (const listener of observation.listeners) {
          addressedListeners.add(listener);
        }
      }
    }
    const capabilitiesChanged = capabilityListeners.size > 0 && capabilityValues !== null;
    capabilityValues = null;
    if (capabilitiesChanged) {
      notify(capabilityListeners);
    }
    notify(addressedListeners);
    if (rootChanged) notify(rootListeners);
  };

  const $resolveFocusedNote = (): ListItemNode | null => {
    const focusKey = $resolveFocusNoteKey(editor);
    const focusNode = focusKey ? $getNodeByKey(focusKey) : null;
    return isContentItem(focusNode) ? focusNode : null;
  };

  const $getNestedChildNoteIds = (note: ListItemNode): NoteId[] => {
    const list = getNestedList(note);
    return list ? $getChildNoteIds(list) : [];
  };

  const $getParentNoteId = (note: ListItemNode): NoteId | null => {
    const parent = getParentContentItem(note);
    return parent ? $requireContentItemNoteId(parent) : null;
  };

  // Reading a whole document addresses every note, so each lookup must not walk the outline.
  let noteKeyIndex: { state: EditorState; keys: Map<NoteId, NodeKey> } | null = null;
  const $findIndexedNote = (state: EditorState, noteId: NoteId): ListItemNode | null => {
    if (noteKeyIndex?.state !== state) {
      const keys = new Map<NoteId, NodeKey>();
      forEachContentItemInOutline($requireRootContentList(), (item) => {
        const itemNoteId = $requireContentItemNoteId(item);
        if (!keys.has(itemNoteId)) keys.set(itemNoteId, item.getKey());
      });
      noteKeyIndex = { state, keys };
    }
    const key = noteKeyIndex.keys.get(noteId);
    const note = key === undefined ? null : $getNodeByKey(key);
    return $isListItemNode(note) ? note : null;
  };

  const readAddressedNote = <T>(noteId: NoteId, read: (note: ListItemNode | null) => T): T => {
    if (!started || disposed || !sourceReady) {
      return read(null);
    }
    const state = editor.getEditorState();
    return state.read(() => read($findIndexedNote(state, noteId)), { editor });
  };

  const readNoteObservation = (noteId: NoteId): AddressedNoteValues | null | undefined => {
    try {
      return readAddressedNote(noteId, (note) => {
        if (note === null) return null;
        const branch = $branchOf(note);
        return {
          parentId: $getParentNoteId(note),
          folded: $isNoteFolded(note),
          text: getNoteOwnText(note),
          body: getNoteBodyText(note),
          checked: $getNoteChecked(note) === true,
          canToggleChecked: $canToggleChecked(note, branch),
          childListType: $getNestedListType(note),
          childListTypeChanges: $childListTypeChanges(note, branch),
          childIds: $getNestedChildNoteIds(note),
        };
      });
    } catch {
      // Invalidate the observation; consumers reread to receive the original error.
      return undefined;
    }
  };

  const requireAddressedNote = <T>(noteId: NoteId, read: (note: ListItemNode) => T): T => readAddressedNote(noteId, (note) => {
    if (!note) {
      throw new NoteUnavailableError(noteId);
    }
    return read(note);
  });

  const readRootObservation = (): RootValues | null | undefined => {
    if (!started || disposed || !sourceReady) return null;
    try {
      return editor.getEditorState().read(() => {
        const list = $requireRootContentList();
        return { childListType: $getListTypeOfList(list), childIds: $getChildNoteIds(list) };
      }, { editor });
    } catch {
      // Consumers reread the root to receive the original failure.
      return undefined;
    }
  };

  const writable = () => started && !disposed && sourceReady && editor.isEditable();

  const readCanToggleFold = () => {
    if (!started || disposed || !sourceReady) return false;
    return editor.getEditorState().read(() => {
      const note = $resolveFocusedNote();
      return note ? $canOfferFold(editor, note) : false;
    }, { editor });
  };

  const readCanDelete = () => {
    if (!writable()) return false;
    return editor.getEditorState().read(() => $canDeleteFocusedOrSelectedNotes(editor), { editor });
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
    if (!started || disposed || !sourceReady) return null;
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
    if (disposed || !started || !sourceReady) {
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
    if (!started || disposed || !sourceReady) {
      return Promise.reject(new IneligibleOperationError('The document is not available.'));
    }
    if (!writable()) {
      return Promise.reject(new IneligibleOperationError('The document is read-only.'));
    }
    return new Promise<T>((resolve, reject) => {
      let result: T;
      editor.update(() => {
        try {
          result = operation();
        } catch (error) {
          reject(error);
          // An ineligible operation throws before mutating, so nothing needs recovery.
          if (error instanceof IneligibleOperationError) return;
          // Preserve Lexical's recovery even when the host reports without rethrowing.
          throw error;
        }
      }, { onUpdate: () => resolve(result) });
    });
  };

  const $requireNote = (noteId: NoteId): ListItemNode => {
    const note = $findNoteById(noteId);
    if (!note) {
      throw new NoteUnavailableError(noteId);
    }
    return note;
  };

  const updateAddressedNote = (
    noteId: NoteId,
    operation: (note: ListItemNode) => void,
  ): Promise<void> => updateDocument(() => {
    operation($requireNote(noteId));
  });

  /** Inserts under the addressed note, or at the top level for the document root. */
  const appendChildren = (parentNoteId: NoteId | null, notes: readonly NewNote[]): Promise<NoteId[]> =>
    updateDocument(() => {
      if (hasLineBreak(notes)) {
        throw new IneligibleOperationError('Note text cannot contain a line break.');
      }
      const parent = parentNoteId === null ? null : $requireNote(parentNoteId);
      if (notes.length === 0) {
        return [];
      }
      if (parent) {
        return $appendNewNotes($getOrCreateChildList(parent), notes);
      }
      return $appendNewNotes($requireRootContentList(), notes, $getDocumentPlaceholder());
    });

  const refresh = (forceRoot = false) => {
    pending = false;
    if (!started || disposed) {
      return;
    }

    let capabilitiesChanged = false;
    let rootChanged = forceRoot;
    const addressedListeners = new Set<() => void>();

    if (!sourceReady) {
      publishUnavailable(forceRoot);
      return;
    }

    if (rootListeners.size > 0 && rootDirty) {
      rootDirty = false;
      const next = readRootObservation();
      rootChanged ||= rootValues == null || next == null
        || rootValues.childListType !== next.childListType
        || !sameIds(rootValues.childIds, next.childIds);
      rootValues = next;
    }

    if (capabilityListeners.size > 0 && capabilitiesDirty) {
      capabilitiesDirty = false;
      const next = readCapabilityObservation();
      capabilitiesChanged = capabilityValues === undefined || next === undefined
        || !capabilityValuesEqual(capabilityValues, next);
      capabilityValues = next;
    }

    if (addressedNotesDirty) {
      addressedNotesDirty = false;
      for (const [noteId, observation] of addressedNotes) {
        const next = readNoteObservation(noteId);
        if (observation.values === undefined || next === undefined || !addressedNoteValuesEqual(observation.values, next)) {
          observation.values = next;
          for (const listener of observation.listeners) {
            addressedListeners.add(listener);
          }
        }
      }
    }

    // Refresh observations before invoking listeners, which may mutate notes.
    if (capabilitiesChanged) {
      notify(capabilityListeners);
    }
    notify(addressedListeners);
    if (rootChanged) notify(rootListeners);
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
    documentLifetime.abort();
    stop();
    unregisterHistory();
    unregisterHistory = () => {};
    capabilityListeners.clear();
    addressedNotes.clear();
    rootListeners.clear();
  };

  const rootNote = createDocumentNote(docId, {
    isActive: () => started,
    signal: documentLifetime.signal,
    content: {
      getChildren: () => {
        if (!started || disposed || !sourceReady) {
          throw new NoteUnavailableError(docId);
        }
        return editor.getEditorState()
          .read(() => $getChildNoteIds($requireRootContentList()), { editor })
          .map(createNoteRef);
      },
      getChildListType: () => {
        if (!started || disposed || !sourceReady) {
          throw new NoteUnavailableError(docId);
        }
        return editor.getEditorState().read(() => $getListTypeOfList($requireRootContentList()), { editor });
      },
      appendChildren: (notes: readonly NewNote[]) => appendChildren(null, notes),
      subscribe: (listener) => {
        if (rootListeners.size === 0) rootValues = readRootObservation();
        const registration = () => {
          if (rootListeners.has(registration)) listener();
        };
        rootListeners.add(registration);
        return () => {
          if (!rootListeners.delete(registration)) return;
          if (rootListeners.size === 0) {
            rootDirty = false;
            rootValues = null;
          }
        };
      },
    },
  });

  function createNoteRef(noteId: NoteId): EditorNote {
    const kind = () => 'editor-note' as const;
    const handle: EditorNote = {
      getId: () => noteId,
      getKind: kind,
      as: createNoteAs(noteId, kind, () => handle),
      getParent: () => {
        const parentId = requireAddressedNote(noteId, $getParentNoteId);
        return parentId === null ? rootNote.content : createNoteRef(parentId);
      },
      getChildren: () => requireAddressedNote(noteId, $getNestedChildNoteIds).map(createNoteRef),
      appendChildren: (notes) => appendChildren(noteId, notes),
      getText: () => requireAddressedNote(noteId, getNoteOwnText),
      getBody: () => requireAddressedNote(noteId, getNoteBodyText),
      getFolded: () => requireAddressedNote(noteId, $isNoteFolded),
      getChecked: () => requireAddressedNote(noteId, (note) => $getNoteChecked(note) === true),
      getChildListType: () => requireAddressedNote(noteId, $getNestedListType),
      canToggleFold: () => editor.isEditable() && readAddressedNote(noteId, (note) => note !== null && noteHasChildren(note)),
      canToggleChecked: () => editor.isEditable() && readAddressedNote(noteId, (note) => note !== null && $canToggleChecked(note)),
      canSetChildListType: () => editor.isEditable() && readAddressedNote(noteId, (note) => note !== null && noteHasChildren(note)),
      toggleFold: () => updateAddressedNote(noteId, (note) => {
        if (!noteHasChildren(note)) {
          throw new IneligibleOperationError('Only a note with children can fold.');
        }
        $setNoteFolded(note, !$isNoteFolded(note));
      }),
      toggleChecked: () => updateAddressedNote(noteId, (note) => $asNoteOperation(() => $setNotesChecked([note], 'toggle'))),
      setChildListType: (listType) => updateAddressedNote(noteId, (note) => {
        if (!noteHasChildren(note)) {
          throw new IneligibleOperationError('Only a note with children has a child list.');
        }
        $asNoteOperation(() => $applyNoteOperations([{ op: 'setListType', target: noteId, listType }]));
      }),
      getChildListTypeChanges: () => {
        const changes = requireAddressedNote(noteId, $childListTypeChanges);
        return editor.isEditable() ? changes : [];
      },
      zoom: () => {
        if (readAddressedNote(noteId, (note) => note !== null)) {
          editor.dispatchCommand(ZOOM_TO_NOTE_COMMAND, { noteId });
        }
      },
      subscribe: (listener) => {
        if (disposed) {
          return () => {};
        }
        let observation = addressedNotes.get(noteId);
        if (!observation) {
          observation = {
            listeners: new Set(),
            values: readNoteObservation(noteId),
          };
          addressedNotes.set(noteId, observation);
        }
        const registration = () => {
          if (observation.listeners.has(registration)) listener();
        };
        observation.listeners.add(registration);
        return () => {
          if (!observation.listeners.delete(registration)) return;
          if (observation.listeners.size === 0) {
            addressedNotes.delete(noteId);
          }
        };
      },
    };
    return Object.freeze(handle);
  }

  const editorSession: EditorSession = {
    documentId: docId,
    search: async (options) => {
      if (disposed || !started || !sourceReady) {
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
    noteRef: createNoteRef,
    root: rootNote,
    view: {
      zoomOut: () => {
        if (started && !disposed && sourceReady) editor.dispatchCommand(ZOOM_OUT_COMMAND, undefined);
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
      toggleChecked: (target) => {
        if (!writable()) return;
        if (!target) {
          editor.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle' });
          return;
        }
        editor.update(() => {
          const note = $findNoteById(target.noteId);
          if (note && isWithinBoundary(note, $resolveViewRoot(editor))) {
            editor.dispatchCommand(SET_NOTE_CHECKED_COMMAND, { state: 'toggle', noteItemKey: note.getKey() });
          }
        });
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
        if (dirtyElements.size > 0 || dirtyLeaves.size > 0) {
          if (rootListeners.size > 0) rootDirty = true;
          if (addressedNotes.size > 0) {
            addressedNotesDirty = true;
          }
        }
        if (capabilityListeners.size > 0) {
          capabilitiesDirty = true;
        }
        if (capabilitiesDirty || addressedNotesDirty || rootDirty) {
          schedule();
        }
      }),
      subscribeViewRoot(editor, () => {
        if (capabilityListeners.size > 0) {
          capabilitiesDirty = true;
          schedule();
        }
      }),
      // Editability gates what can change without changing the document, so the values compared stay equal.
      editor.registerEditableListener(() => {
        capabilityValues = undefined;
        capabilitiesDirty = capabilityListeners.size > 0;
        for (const observation of addressedNotes.values()) observation.values = undefined;
        addressedNotesDirty = addressedNotes.size > 0;
        schedule();
      }),
    );

    capabilitiesDirty = capabilityListeners.size > 0;
    addressedNotesDirty = addressedNotes.size > 0;
    rootDirty = rootListeners.size > 0;
    refresh(true);
    return stop;
  };

  const setSourceReady = (nextReady: boolean) => {
    if (disposed || sourceReady === nextReady) {
      return;
    }
    sourceReady = nextReady;
    if (!sourceReady) {
      publishUnavailable();
      return;
    }
    capabilitiesDirty = capabilityListeners.size > 0;
    addressedNotesDirty = addressedNotes.size > 0;
    rootDirty = rootListeners.size > 0;
    if (started) {
      schedule();
    }
  };

  return { dispose, editorSession, setSourceReady, start };
}

export function useLexicalEditorSession({
  editor,
  docId,
  ready: sourceReady = false,
}: UseLexicalEditorSessionOptions): EditorSession {
  const lifecycle = useMemo(
    () => ({
      generation: 0,
      runtime: createLexicalEditorSessionRuntime({ editor, docId }),
    }),
    [docId, editor],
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
