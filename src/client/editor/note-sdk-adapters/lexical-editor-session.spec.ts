import { stopHistoryCapture } from '#client/editor/runtime/history';
import { $getNoteById, $getNoteByText, createMountedLexicalEditor, getNoteKey, meta, placeCaretAtNote, selectNoteRange, typeText } from '#tests';
import { $getNoteChecked, markerState } from '#client/editor/outline/note-state';
import { waitFor } from '@testing-library/react';
import { $createListItemNode, $createListNode, $isListItemNode } from '@lexical/list';
import {
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $setState,
  createEditor,
  CAN_UNDO_COMMAND,
  CAN_REDO_COMMAND,
  REDO_COMMAND,
  UNDO_COMMAND,
} from 'lexical';
import type { LexicalEditor, TextNode } from 'lexical';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { NoteRefusal } from '#note-sdk';
import type { EditorNoteHandle, EditorSession } from '#note-sdk';
import { editorConfig } from '#client/editor/runtime/config';
import { $addNoteBody } from '#client/editor/features/note-body/note-body-ops';
import {
  DELETE_SELECTED_NOTES_COMMAND,
  INDENT_NOTES_COMMAND,
  OUTDENT_NOTES_COMMAND,
  REORDER_NOTES_DOWN_COMMAND,
  REORDER_NOTES_UP_COMMAND,
  SET_NOTE_CHECKED_COMMAND,
  SET_NOTE_FOLD_COMMAND,
  ZOOM_TO_NOTE_COMMAND,
} from '#client/editor/foundation/commands';
import { $setNoteFolded } from '#client/editor/outline/fold-state';
import { $resolveViewRoot, setViewRoot } from '#client/editor/outline/view-root';
import { editorNodes } from '#client/editor/runtime/nodes';
import { $getNoteId, noteIdState } from '#client/editor/runtime/note-ids/note-id-state';
import { createLexicalEditorSessionRuntime } from './lexical-editor-session';

async function flushObservations(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

// The editor session observes these deprecated commands; see the TODO(deps) in lexical-editor-session.ts.
function setCanUndo(editor: LexicalEditor, available: boolean): void {
  // eslint-disable-next-line ts/no-deprecated -- tracked by the TODO(deps) in lexical-editor-session.ts.
  editor.dispatchCommand(CAN_UNDO_COMMAND, available);
}

function setCanRedo(editor: LexicalEditor, available: boolean): void {
  // eslint-disable-next-line ts/no-deprecated -- tracked by the TODO(deps) in lexical-editor-session.ts.
  editor.dispatchCommand(CAN_REDO_COMMAND, available);
}

function $createNote(noteId: string, text: string) {
  const note = $createListItemNode();
  $setState(note, noteIdState, noteId);
  note.append($createTextNode(text));
  return note;
}

function $setSingleNoteDocument(noteId: string, text: string): void {
  $getRoot().clear().append($createListNode('bullet').append($createNote(noteId, text)));
}

const SEARCH_ALL = { query: '', limit: 10, childPreviewLimit: 2 };

/** The handle for note `noteId` of the session's document, or for the document itself when omitted. */
function noteOf({ documentId, notes }: EditorSession, noteId?: string): EditorNoteHandle {
  return notes.note(noteId === undefined ? `${documentId}/README.md` : `${documentId}_${noteId}`);
}

async function foldedOf(editorSession: EditorSession, noteId: string): Promise<boolean | undefined> {
  return (await noteOf(editorSession, noteId).read({ depth: 0 })).folded;
}

async function checkedOf(editorSession: EditorSession, noteIds: readonly string[]): Promise<(boolean | undefined)[]> {
  return Promise.all(noteIds.map(async (noteId) => (await noteOf(editorSession, noteId).read({ depth: 0 })).checked));
}

describe('lexical editor session', () => {
  it('reads current focus, selection, and history capabilities without subscribing', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(runtime.dispose);
    const { editorSession } = runtime;

    await placeCaretAtNote(remdo, 'note1');
    expect(editorSession.focus.canToggleFold()).toBe(false);
    expect(editorSession.selection.canDelete()).toBe(true);
    await placeCaretAtNote(remdo, 'note2');
    expect(editorSession.focus.canToggleFold()).toBe(true);

    setCanUndo(remdo.editor, true);
    setCanRedo(remdo.editor, true);
    expect(editorSession.history.canUndo()).toBe(true);
    expect(editorSession.history.canRedo()).toBe(true);

    const unsubscribe = editorSession.subscribeCapabilities(() => {});
    unsubscribe();
    await placeCaretAtNote(remdo, 'note3');
    setCanUndo(remdo.editor, false);
    expect(editorSession.focus.canToggleFold()).toBe(false);
    expect(editorSession.history.canUndo()).toBe(false);
  });

  it('returns false for capabilities and holds no notes while their source is unavailable', meta({ fixture: 'flat' }), ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
    onTestFinished(runtime.dispose);
    const { editorSession } = runtime;
    const reads = [
      editorSession.focus.canToggleFold, editorSession.selection.canDelete, editorSession.history.canUndo, editorSession.history.canRedo,
      () => editorSession.document.holds(`${editorSession.documentId}_note1`),
    ];

    for (const read of reads) expect(read()).toBe(false);
    const stop = runtime.start();
    for (const read of reads) expect(read()).toBe(false);
    runtime.setSourceReady(true);
    expect(editorSession.focus.canToggleFold()).toBe(false);
    expect(editorSession.history.canUndo()).toBe(false);
    stop();
    for (const read of reads) expect(read()).toBe(false);
    runtime.dispose();
    runtime.start();
    for (const read of reads) expect(read()).toBe(false);
  });

  it('observes unavailable-source recovery without losing history state', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
    onTestFinished(runtime.dispose);
    const values: boolean[] = [];
    runtime.editorSession.subscribeCapabilities(() => values.push(runtime.editorSession.history.canUndo()));
    runtime.start();
    setCanUndo(remdo.editor, true);
    runtime.setSourceReady(true);
    await flushObservations();
    expect(values).toEqual([true]);

    runtime.setSourceReady(false);
    expect(runtime.editorSession.history.canUndo()).toBe(false);
    runtime.setSourceReady(true);
    expect(runtime.editorSession.history.canUndo()).toBe(true);
    await flushObservations();
    expect(values).toEqual([true, false, true]);
  });

  it('notifies source recovery even when capability values stay false', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
    onTestFinished(runtime.dispose);
    runtime.start();
    runtime.setSourceReady(true);
    const values: boolean[] = [];
    runtime.editorSession.subscribeCapabilities(() => values.push(runtime.editorSession.focus.canToggleFold()));

    runtime.setSourceReady(false);
    expect(values).toEqual([false]);
    runtime.setSourceReady(true);
    await flushObservations();
    expect(values).toEqual([false, false]);
  });

  it('keeps registrations independent and repeated cleanup cannot remove a later subscription', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(runtime.dispose);
    const listener = vi.fn();
    const first = runtime.editorSession.subscribeCapabilities(listener);
    const second = runtime.editorSession.subscribeCapabilities(listener);
    first();
    first();
    setCanUndo(remdo.editor, true);
    await flushObservations();
    expect(listener).toHaveBeenCalledOnce();

    second();
    const third = runtime.editorSession.subscribeCapabilities(listener);
    second();
    setCanUndo(remdo.editor, false);
    await flushObservations();
    expect(listener).toHaveBeenCalledTimes(2);
    third();
    setCanUndo(remdo.editor, true);
    await flushObservations();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(runtime.editorSession.history.canUndo()).toBe(true);
  });

  it('preserves unexpected read failures and observes recovery from a failed initial read', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(runtime.dispose);
    await placeCaretAtNote(remdo, 'note2');
    const failure = new Error('Capability read failed');
    const read = vi.spyOn(remdo.editor.getEditorState(), 'read').mockImplementation(() => { throw failure; });
    expect(runtime.editorSession.focus.canToggleFold).toThrow(failure);
    expect(runtime.editorSession.selection.canDelete).toThrow(failure);
    const values: boolean[] = [];
    const unsubscribe = runtime.editorSession.subscribeCapabilities(() => values.push(runtime.editorSession.focus.canToggleFold()));
    onTestFinished(unsubscribe);

    read.mockRestore();
    setCanUndo(remdo.editor, true);
    await flushObservations();
    expect(values).toEqual([true]);
  });

  it('notifies existing listeners when a capability read fails and recovers', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(runtime.dispose);
    await placeCaretAtNote(remdo, 'note2');
    const values: unknown[] = [];
    const unsubscribe = runtime.editorSession.subscribeCapabilities(() => {
      try {
        values.push(runtime.editorSession.focus.canToggleFold());
      } catch (error) {
        values.push(error);
      }
    });
    onTestFinished(unsubscribe);
    const failure = new Error('Capability read failed');
    setCanUndo(remdo.editor, true);
    const read = vi.spyOn(remdo.editor.getEditorState(), 'read').mockImplementation(() => { throw failure; });
    await flushObservations();
    expect(values).toEqual([failure]);

    read.mockRestore();
    setCanUndo(remdo.editor, false);
    await flushObservations();
    expect(values).toEqual([failure, true]);
  });

  it('allows a capability listener to invoke an operation after publication', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(runtime.dispose);
    await placeCaretAtNote(remdo, 'note1');
    const unsubscribe = runtime.editorSession.subscribeCapabilities(() => {
      if (runtime.editorSession.focus.canToggleFold()) {
        unsubscribe();
        runtime.editorSession.focus.toggleFold();
      }
    });
    onTestFinished(unsubscribe);

    await placeCaretAtNote(remdo, 'note2');
    await waitFor(async () => expect(await foldedOf(runtime.editorSession, 'note2')).toBe(true));
  });

  it('notifies once per change of the document and reads each move where it left the note', meta({ fixture: 'tree-list-types' }), async ({ remdo }) => {
    const { editorSession } = remdo;
    const listener = vi.fn();
    onTestFinished(editorSession.subscribe(listener));
    const childTexts = async (noteId?: string) => (await noteOf(editorSession, noteId).read()).children!.map(({ text }) => text);

    await placeCaretAtNote(remdo, 'note2');
    editorSession.selection.moveDown();

    await waitFor(() => expect(listener).toHaveBeenCalledOnce());
    expect(await childTexts('note3')).toEqual(['note2', 'note4']);
    expect(await childTexts('note1')).toEqual([]);

    editorSession.selection.outdent();
    await waitFor(() => expect(listener).toHaveBeenCalledTimes(2));
    expect(await childTexts()).toEqual(['note1', 'note3', 'note2', 'note5']);
  });

  it('reads the current state without subscribing, unsaved edits included', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({
      editor: remdo.editor,
      docId: remdo.getCollabDocId(),
    });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(() => runtime.dispose());
    const note = noteOf(runtime.editorSession, 'note2');

    await remdo.mutate(() => {
      $addNoteBody($getNoteByText('note2')).append($createTextNode('details'));
    });

    const read = await note.read();
    expect(read.text).toBe('note2');
    expect(read.children!.map(({ kind, text }) => [kind, text])).toEqual([['body', 'details'], ['outlineNote', 'note3']]);
    expect(read.version).toBeUndefined();
  });

  it('rejects search until the runtime starts and the source is ready', meta({ fixture: 'basic' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({
      editor: remdo.editor,
      docId: remdo.getCollabDocId(),
    });
    onTestFinished(() => runtime.dispose());
    await expect(runtime.editorSession.search(SEARCH_ALL)).rejects.toThrow('not available');
    runtime.start();
    await expect(runtime.editorSession.search(SEARCH_ALL)).rejects.toThrow('not available');
    runtime.setSourceReady(true);
    const results = await runtime.editorSession.search(SEARCH_ALL);
    expect(results.flatResults.map(({ note }) => note.id)).toEqual(['note1', 'note2', 'note3']);
  });

  it('does not publish capabilities when focus moves between notes with equal capabilities', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({
      editor: remdo.editor,
      docId: remdo.getCollabDocId(),
    });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(() => runtime.dispose());
    const listener = vi.fn();
    runtime.editorSession.subscribeCapabilities(listener);

    await placeCaretAtNote(remdo, 'note1');
    await flushObservations();
    expect(runtime.editorSession.selection.canDelete()).toBe(true);
    listener.mockClear();

    await placeCaretAtNote(remdo, 'note3');
    await flushObservations();

    expect(runtime.editorSession.selection.canDelete()).toBe(true);
    expect(listener).not.toHaveBeenCalled();
  });

  it('resolves note references after editor-state replacement', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(runtime.dispose);
    const { editorSession } = runtime;
    const note = noteOf(editorSession, 'note2');

    const serialized = remdo.getEditorState();
    remdo.editor.setEditorState(remdo.editor.parseEditorState(JSON.stringify(serialized)));
    await note.setFolded(true);
    await note.setListType('number');
    await note.setChecked(true);

    expect(remdo).toMatchDocument('- note1\n- ~~note2~~\n    - folded:: true\n    1. ~~note3~~');
  });

  it('publishes focus, fold, deletion, view, and eager history capability', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({
      editor: remdo.editor,
      docId: remdo.getCollabDocId(),
    });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(() => {
      setViewRoot(remdo.editor, null);
      runtime.dispose();
    });

    // History events are cached for a toolbar that subscribes later.
    setCanUndo(remdo.editor, true);
    const capabilityListener = vi.fn();
    runtime.editorSession.subscribeCapabilities(capabilityListener);
    await placeCaretAtNote(remdo, 'note2');
    expect(runtime.editorSession.focus.canToggleFold()).toBe(true);
    expect(runtime.editorSession.selection.canDelete()).toBe(true);
    expect(runtime.editorSession.history.canUndo()).toBe(true);
    expect(runtime.editorSession.history.canRedo()).toBe(false);
    await flushObservations();

    capabilityListener.mockClear();
    setViewRoot(remdo.editor, getNoteKey(remdo, 'note2'));

    await waitFor(() => expect(capabilityListener).toHaveBeenCalledOnce());
    expect(runtime.editorSession.focus.canToggleFold()).toBe(false);
  });

  it('delegates selection operations and folds only an addressed note with children', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(runtime.dispose);
    const { editorSession } = runtime;
    const { selection } = editorSession;

    await placeCaretAtNote(remdo, 'note5');
    selection.toggleChecked();
    await waitFor(() => {
      expect(remdo.editor.read(() => $getNoteChecked($getNoteByText('note5')))).toBe(true);
    });

    // A note without children has nothing to fold; a missing one can't fold.
    await expect(noteOf(editorSession, 'note7').setFolded(true)).resolves.toBeUndefined();
    await expect(noteOf(editorSession, 'missing').setFolded(true)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await noteOf(editorSession, 'note6').setFolded(true);
    expect([await foldedOf(editorSession, 'note6'), await foldedOf(editorSession, 'note7')]).toEqual([true, false]);
  });

  it('searches the current hierarchy after moving and deleting notes', meta({ fixture: 'basic' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({
      editor: remdo.editor,
      docId: remdo.getCollabDocId(),
    });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(() => runtime.dispose());

    await placeCaretAtNote(remdo, 'note3');
    runtime.editorSession.selection.indent();
    await waitFor(async () => {
      const { flatResults } = await runtime.editorSession.search(SEARCH_ALL);
      expect(flatResults.map(({ path }) => path.map(({ id }) => id))).toEqual([
        ['note1'], ['note1', 'note2'], ['note1', 'note3'],
      ]);
    });

    runtime.editorSession.selection.moveUp();
    await waitFor(async () => {
      const { flatResults } = await runtime.editorSession.search(SEARCH_ALL);
      expect(flatResults.map(({ note }) => note.id)).toEqual(['note1', 'note3', 'note2']);
    });

    runtime.editorSession.selection.delete();
    await waitFor(async () => {
      const { flatResults } = await runtime.editorSession.search(SEARCH_ALL);
      expect(flatResults.map(({ note }) => note.id)).toEqual(['note1', 'note2']);
      expect(flatResults[0]!.note.children?.noteIds).toEqual(['note2']);
    });
  });

  it('reads a call\'s change once it resolves, and refuses a note the document lacks', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(runtime.dispose);
    const note = noteOf(runtime.editorSession, 'note2');
    const missing = noteOf(runtime.editorSession, 'missing');

    await note.setText({ text: 'changed' });

    expect((await note.read()).text).toBe('changed');
    await expect(missing.read()).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(runtime.editorSession.notes.call([
      { op: 'setText', target: note.ref, text: 'again' },
      { op: 'setText', target: missing.ref, text: 'x' },
    ])).rejects.toMatchObject({ code: 'NOT_FOUND', index: 1 });
    expect((await note.read()).text).toBe('changed');
  });

  it('notifies document subscribers of changes to its notes, not of caret moves', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(runtime.dispose);
    const listener = vi.fn();
    onTestFinished(runtime.editorSession.subscribe(listener));

    await placeCaretAtNote(remdo, 'note1');
    await flushObservations();
    expect(listener).not.toHaveBeenCalled();

    await remdo.updateNoteText('note2', 'changed');
    await waitFor(() => expect(listener).toHaveBeenCalledOnce());

    listener.mockClear();
    await remdo.mutate(() => {
      $setNoteFolded($getNoteById('note2'), true);
    });
    await waitFor(() => expect(listener).toHaveBeenCalledOnce());
  });

  it('keeps later subscriptions active when an earlier cleanup is repeated', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const { editorSession } = remdo;
    const unsubscribe = editorSession.subscribe(() => {});
    onTestFinished(unsubscribe);
    unsubscribe();
    const listener = vi.fn();
    onTestFinished(editorSession.subscribe(listener));
    unsubscribe();

    await remdo.updateNoteText('note2', 'changed');
    await flushObservations();

    expect(listener).toHaveBeenCalledOnce();
  });

  it('independently releases subscriptions using the same callback', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const listener = vi.fn();
    const unsubscribe = remdo.editorSession.subscribe(listener);
    onTestFinished(unsubscribe);
    onTestFinished(remdo.editorSession.subscribe(listener));
    unsubscribe();

    await remdo.updateNoteText('note2', 'changed');
    await flushObservations();

    expect(listener).toHaveBeenCalledOnce();
  });

  it('folds an addressed note whatever the view shows', meta({ fixture: 'tree' }), async ({ remdo }) => {
    onTestFinished(() => setViewRoot(remdo.editor, null));

    setViewRoot(remdo.editor, getNoteKey(remdo, 'note2'));
    await noteOf(remdo.editorSession, 'note2').setFolded(true);
    expect(await foldedOf(remdo.editorSession, 'note2')).toBe(true);
  });

  it('changes addressed notes outside the zoom boundary while selection toggling stays inside', meta({ fixture: 'tree-complex', viewProps: { zoomNoteId: 'note2' } }), async ({ remdo }) => {
    const editorSession = remdo.editorSession;
    await noteOf(editorSession, 'note6').setFolded(true);
    await noteOf(editorSession, 'note1').setListType('number');
    await noteOf(editorSession, 'note5').setChecked(true);

    editorSession.selection.toggleChecked({ noteId: 'note6' });
    await flushObservations();

    expect(remdo).toMatchDocument('- note1\n    1. note2\n        - note3\n    2. note4\n- ~~note5~~\n- note6\n    - folded:: true\n    - note7');
  });

  it('changes the zoom root and its descendants by address', meta({ fixture: 'tree-complex', viewProps: { zoomNoteId: 'note1' } }), async ({ remdo }) => {
    const editorSession = remdo.editorSession;
    await noteOf(editorSession, 'note1').setListType('number');
    await noteOf(editorSession, 'note2').setFolded(true);
    await noteOf(editorSession, 'note3').setChecked(true);

    await noteOf(editorSession, 'note1').setChecked(true);

    expect(remdo).toMatchDocument('- ~~note1~~\n    1. ~~note2~~\n        - folded:: true\n        - ~~note3~~\n    2. ~~note4~~\n- note5\n- note6\n    - note7');
  });

  it('zooms by stable note ID and applies fold levels within the current view', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
    const editorSession = remdo.editorSession;
    await noteOf(editorSession, 'note2').zoom();
    await waitFor(() => {
      expect(remdo.editor.read(() => $resolveViewRoot(remdo.editor)?.getKey())).toBe(getNoteKey(remdo, 'note2'));
      expect(remdo).toMatchSelection({ state: 'caret', note: 'note3' });
    });

    editorSession.view.zoomOut();
    await waitFor(() => {
      expect(remdo.editor.read(() => $resolveViewRoot(remdo.editor)?.getKey())).toBe(getNoteKey(remdo, 'note1'));
      expect(remdo).toMatchSelection({ state: 'caret', note: 'note2' });
    });
    editorSession.view.foldToLevel(1);
    await waitFor(async () => expect(await foldedOf(editorSession, 'note2')).toBe(true));
    expect([await foldedOf(editorSession, 'note1'), await foldedOf(editorSession, 'note6')]).toEqual([false, false]);

    editorSession.view.foldToLevel(0);
    await waitFor(async () => expect(await foldedOf(editorSession, 'note2')).toBe(false));
    await noteOf(editorSession, 'note6').zoom();
    await waitFor(() => {
      expect(remdo.editor.read(() => $resolveViewRoot(remdo.editor)?.getKey())).toBe(getNoteKey(remdo, 'note6'));
    });
    await expect(noteOf(editorSession, 'missing').zoom()).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(noteOf(editorSession).zoom()).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(remdo.editor.read(() => $resolveViewRoot(remdo.editor)?.getKey())).toBe(getNoteKey(remdo, 'note6'));
  });

  it('distinguishes an addressed subtree from selection-aware checked targeting', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
    const editorSession = remdo.editorSession;
    await selectNoteRange(remdo, 'note2', 'note4');
    await noteOf(editorSession, 'note6').setChecked(true);
    expect(await checkedOf(editorSession, ['note2', 'note3', 'note4', 'note6', 'note7'])).toEqual([false, false, false, true, true]);

    // An addressed operation never widens to other selected notes.
    await noteOf(editorSession, 'note3').setChecked(true);
    expect(await checkedOf(editorSession, ['note1', 'note2', 'note3', 'note4', 'note5'])).toEqual([false, false, true, false, false]);

    editorSession.selection.toggleChecked({ noteId: 'note3' });
    await waitFor(async () => {
      expect(await checkedOf(editorSession, ['note1', 'note2', 'note3', 'note4', 'note5'])).toEqual([false, true, true, true, false]);
    });
    editorSession.selection.toggleChecked({ noteId: 'note6' });
    await waitFor(async () => {
      expect(await checkedOf(editorSession, ['note2', 'note3', 'note4', 'note6', 'note7'])).toEqual([true, true, true, false, false]);
    });
    expect(remdo).toMatchSelection({ state: 'structural', notes: ['note2', 'note3', 'note4'] });
  });

  it('converts only the addressed child list and preserves checked state and deeper lists', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
    const editorSession = remdo.editorSession;
    await noteOf(editorSession, 'note3').setChecked(true);
    await placeCaretAtNote(remdo, 'note6');

    await noteOf(editorSession, 'note1').setListType('number');

    expect(remdo).toMatchDocument('- note1\n    1. note2\n        - ~~note3~~\n    2. note4\n- note5\n- note6\n    - note7');
    expect(remdo).toMatchSelection({ state: 'caret', note: 'note6' });
    // A leaf has no child list to convert, so this changes nothing.
    await expect(noteOf(editorSession, 'note3').setListType('check')).resolves.toMatchObject({ changed: false });
  });

  it('undoes a conversion at once, changes nothing setting the same type, and refuses one the text format can\'t hold', meta({ document: '- p\n    - h\n        - g\n- q\n    - r' }), async ({ remdo }) => {
    // q, a list item after a heading, is already a shape the file can't hold, which converting r leaves as it is.
    await remdo.mutate(() => {
      $setState($getNoteByText('p'), markerState, 'heading:1');
      $setState($getNoteByText('h'), markerState, 'heading:2');
      $setState($getNoteByText('g'), markerState, 'heading:3');
    });
    // Keeps the setup out of the step undo reverts.
    stopHistoryCapture(remdo.editor);
    const editorSession = remdo.editorSession;
    const parent = noteOf(editorSession, 'q');
    const childMarker = async () => (await parent.read()).children![0]!.marker!.kind;

    const before = remdo.getEditorState();
    // g would be a heading under a list item.
    await expect(noteOf(editorSession, 'p').setListType('bullet')).rejects.toBeInstanceOf(NoteRefusal);
    expect(remdo.getEditorState()).toEqual(before);

    await parent.setListType('number');
    expect(await childMarker()).toBe('number');
    const converted = remdo.getEditorState();
    await expect(parent.setListType('number')).resolves.toMatchObject({ changed: false });
    expect(remdo.getEditorState()).toEqual(converted);
    editorSession.history.undo();
    await waitFor(async () => expect(await childMarker()).toBe('bullet'));
  });

  it('changes only the converted notes', meta({ document: '- a\n- p\n    - x\n    - y\n- b\n    - c' }), async ({ remdo }) => {
    const editorSession = remdo.editorSession;
    await placeCaretAtNote(remdo, 'a');
    await typeText(remdo, ' ');
    await remdo.mutate(() => {
      $addNoteBody($getNoteById('a')).append($createTextNode('details'));
    });
    await noteOf(editorSession, 'b').setChecked(true);
    await noteOf(editorSession, 'b').setFolded(true);
    const dirty: string[] = [];
    onTestFinished(remdo.editor.registerUpdateListener(({ dirtyElements, dirtyLeaves, editorState }) => {
      editorState.read(() => {
        for (const key of [...dirtyElements.keys(), ...dirtyLeaves]) {
          const node = $getNodeByKey(key);
          dirty.push($isListItemNode(node) ? $getNoteId(node) ?? 'wrapper' : node?.getType() ?? key);
        }
      });
    }));

    await noteOf(editorSession, 'p').setListType('number');

    // The lists and the item wrapping p's children are dirty only as the converted notes' ancestors.
    expect(dirty.toSorted()).toEqual(['list', 'list', 'root', 'wrapper', 'x', 'y']);
    expect(await foldedOf(editorSession, 'b')).toBe(true);
  });

  it('checks a subtree at once, changing only its notes, and refuses what the text format can\'t hold', meta({ document: '- a\n- p\n    - x\n        - y\n- r\n    - s' }), async ({ remdo }) => {
    const editorSession = remdo.editorSession;
    await placeCaretAtNote(remdo, 'a');
    const dirty: string[] = [];
    const stopListening = remdo.editor.registerUpdateListener(({ dirtyElements, dirtyLeaves, editorState }) => {
      editorState.read(() => {
        for (const key of [...dirtyElements.keys(), ...dirtyLeaves]) {
          const node = $getNodeByKey(key);
          dirty.push($isListItemNode(node) ? $getNoteId(node) ?? 'wrapper' : node?.getType() ?? key);
        }
      });
    });

    await noteOf(editorSession, 'p').setChecked(true);
    stopListening();

    expect(await checkedOf(editorSession, ['p', 'x', 'y'])).toEqual([true, true, true]);
    // Their text nodes stay as they were, only the notes and their ancestors dirty.
    expect(dirty.toSorted()).toEqual(['list', 'list', 'list', 'p', 'root', 'wrapper', 'wrapper', 'x', 'y']);
    expect(remdo).toMatchSelection({ state: 'caret', note: 'a' });
    editorSession.history.undo();
    await waitFor(async () => expect(await checkedOf(editorSession, ['p', 'x', 'y'])).toEqual([false, false, false]));

    // s would be checked with no text to strike through.
    await remdo.mutate(() => ($getNoteById('s').getFirstChildOrThrow() as TextNode).remove());
    const before = remdo.getEditorState();
    await expect(noteOf(editorSession, 'r').setChecked(true)).rejects.toBeInstanceOf(NoteRefusal);
    expect(remdo.getEditorState()).toEqual(before);
  });

  it('refuses reads and calls naming a deleted note, changing nothing', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const { editorSession } = remdo;
    const note = noteOf(editorSession, 'note2');

    await placeCaretAtNote(remdo, 'note2');
    editorSession.selection.delete();

    await waitFor(async () => {
      await expect(note.read()).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
    const afterDeletion = remdo.getEditorState();
    await expect(note.setChecked(true)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(note.setListType('check')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(note.setFolded(true)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    editorSession.selection.toggleChecked({ noteId: 'note2' });
    expect(remdo.getEditorState()).toEqual(afterDeletion);
  });

  it('notifies when the source becomes unavailable and readable again', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
    onTestFinished(runtime.dispose);
    const { editorSession } = runtime;
    const note = noteOf(editorSession, 'note2');
    const unavailable = { code: 'UNAVAILABLE' };
    await expect(note.read()).rejects.toMatchObject(unavailable);
    const stop = runtime.start();
    await expect(note.read()).rejects.toMatchObject(unavailable);
    runtime.setSourceReady(true);
    const listener = vi.fn();
    onTestFinished(editorSession.subscribe(listener));
    expect((await note.read()).text).toBe('note2');

    runtime.setSourceReady(false);
    expect(listener).toHaveBeenCalledOnce();
    await expect(note.read()).rejects.toMatchObject(unavailable);
    await expect(note.setChecked(true)).rejects.toMatchObject(unavailable);
    await expect(note.setFolded(true)).rejects.toMatchObject(unavailable);
    runtime.setSourceReady(true);
    await waitFor(() => expect(listener).toHaveBeenCalledTimes(2));
    expect((await note.read()).checked).toBe(false);
    stop();
    await expect(note.read()).rejects.toMatchObject(unavailable);
  });

  it('reads a deleted note again once undo restores it, until disposal', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(runtime.dispose);
    const { editorSession } = runtime;
    const note = noteOf(editorSession, 'note2');

    await placeCaretAtNote(remdo, 'note2');
    editorSession.selection.delete();
    await waitFor(async () => {
      await expect(note.read()).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    editorSession.history.undo();
    await waitFor(async () => expect((await note.read()).text).toBe('note2'));

    runtime.dispose();
    await expect(note.read()).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });

  it('maps each named operation to its semantic editor command', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({
      editor: remdo.editor,
      docId: remdo.getCollabDocId(),
    });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(() => runtime.dispose());
    const dispatch = vi.spyOn(remdo.editor, 'dispatchCommand');

    dispatch.mockClear();
    runtime.editorSession.selection.indent();
    expect(dispatch).toHaveBeenCalledWith(INDENT_NOTES_COMMAND, undefined);

    dispatch.mockClear();
    runtime.editorSession.selection.outdent();
    expect(dispatch).toHaveBeenCalledWith(OUTDENT_NOTES_COMMAND, undefined);

    dispatch.mockClear();
    runtime.editorSession.selection.moveUp();
    expect(dispatch).toHaveBeenCalledWith(REORDER_NOTES_UP_COMMAND, undefined);

    dispatch.mockClear();
    runtime.editorSession.selection.moveDown();
    expect(dispatch).toHaveBeenCalledWith(REORDER_NOTES_DOWN_COMMAND, undefined);

    dispatch.mockClear();
    runtime.editorSession.selection.toggleChecked();
    expect(dispatch).toHaveBeenCalledWith(SET_NOTE_CHECKED_COMMAND, { state: 'toggle' });

    dispatch.mockClear();
    runtime.editorSession.selection.delete();
    expect(dispatch).toHaveBeenCalledWith(DELETE_SELECTED_NOTES_COMMAND, undefined);

    dispatch.mockClear();
    runtime.editorSession.history.undo();
    expect(dispatch).toHaveBeenCalledWith(UNDO_COMMAND, undefined);

    dispatch.mockClear();
    runtime.editorSession.history.redo();
    expect(dispatch).toHaveBeenCalledWith(REDO_COMMAND, undefined);

    await placeCaretAtNote(remdo, 'note6');
    dispatch.mockClear();
    runtime.editorSession.focus.toggleFold();
    expect(dispatch).toHaveBeenCalledWith(SET_NOTE_FOLD_COMMAND, {
      state: 'toggle',
      noteItemKey: getNoteKey(remdo, 'note6'),
    });
  });

  it('allows a subscriber to call operations after publication', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(runtime.dispose);
    const { editorSession } = runtime;
    let armed = false;
    editorSession.subscribe(() => {
      if (armed) {
        armed = false;
        void noteOf(editorSession, 'note2').setChecked(true);
      }
    });
    armed = true;

    await placeCaretAtNote(remdo, 'note1');
    await typeText(remdo, '!');

    await waitFor(async () => expect(await checkedOf(editorSession, ['note2'])).toEqual([true]));
  });

  it('withdraws capabilities and rejects search until the source becomes ready again', meta({ fixture: 'basic' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({
      editor: remdo.editor,
      docId: remdo.getCollabDocId(),
    });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(() => runtime.dispose());
    await placeCaretAtNote(remdo, 'note3');
    runtime.editorSession.subscribeCapabilities(() => {});
    expect(runtime.editorSession.history.canUndo).not.toThrow();

    runtime.setSourceReady(false);
    await expect(runtime.editorSession.search(SEARCH_ALL)).rejects.toThrow('not available');
    expect(runtime.editorSession.history.canUndo()).toBe(false);
    await expect(noteOf(runtime.editorSession).read()).rejects.toMatchObject({ code: 'UNAVAILABLE' });

    await typeText(remdo, 'fresh ');
    runtime.setSourceReady(true);

    const { flatResults } = await runtime.editorSession.search({ ...SEARCH_ALL, query: 'fresh' });
    expect(flatResults.map(({ note }) => note.text)).toEqual(['fresh note3']);
    expect(runtime.editorSession.history.canUndo).not.toThrow();
  });

  it('retains history capability changes across a stop and restart', meta({ fixture: 'flat' }), ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({
      editor: remdo.editor,
      docId: remdo.getCollabDocId(),
    });
    const stop = runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(() => runtime.dispose());
    runtime.editorSession.subscribeCapabilities(() => {});
    expect(runtime.editorSession.history.canUndo).not.toThrow();

    stop();
    setCanUndo(remdo.editor, true);
    expect(runtime.editorSession.history.canUndo()).toBe(false);

    runtime.start();
    expect(runtime.editorSession.history.canUndo()).toBe(true);
  });

  it('surfaces invalid source state and reads a later valid state', async () => {
    const mounted = createMountedLexicalEditor({
      namespace: 'editor-session-error-recovery',
      nodes: editorNodes,
      onError: (error) => { throw error; },
    });
    onTestFinished(mounted.dispose);
    mounted.editor.update(() => $setSingleNoteDocument('first', 'First'), { discrete: true });
    const runtime = createLexicalEditorSessionRuntime({
      editor: mounted.editor,
      docId: 'document',
    });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(() => runtime.dispose());
    expect((await runtime.editorSession.search(SEARCH_ALL)).flatResults[0]!.note.text).toBe('First');
    const note = noteOf(runtime.editorSession, 'first');
    const observed: unknown[] = [];
    const unsubscribe = runtime.editorSession.subscribe(() => {
      note.read().then(({ text }) => observed.push(text), (error: unknown) => observed.push(error));
    });
    onTestFinished(unsubscribe);

    mounted.editor.update(() => $getRoot().clear(), { discrete: true });
    await expect(runtime.editorSession.search(SEARCH_ALL)).rejects.toThrow('Missing document root list');
    await waitFor(() => expect(observed.at(-1)).toMatchObject({ code: 'NOT_FOUND' }));

    mounted.editor.update(() => $setSingleNoteDocument('first', 'First'), { discrete: true });
    await waitFor(() => expect(observed.at(-1)).toBe('First'));
    expect((await runtime.editorSession.search(SEARCH_ALL)).flatResults[0]!.note.text).toBe('First');
    unsubscribe();
  });

  for (const rethrow of [false, true]) {
    it(`rejects a call failing in the editor when the host rethrows: ${rethrow}`, meta({ fixture: 'tree' }), async ({ remdo }) => {
      const errors: Error[] = [];
      const mounted = createMountedLexicalEditor({
        namespace: 'editor-session-operation-error',
        nodes: editorNodes,
        onError: (error) => {
          errors.push(error);
          if (rethrow) throw error;
        },
      });
      onTestFinished(mounted.dispose);
      mounted.editor.setEditorState(mounted.editor.parseEditorState(remdo.editor.getEditorState().toJSON()));
      const runtime = createLexicalEditorSessionRuntime({ editor: mounted.editor, docId: 'document' });
      runtime.start();
      runtime.setSourceReady(true);
      onTestFinished(runtime.dispose);
      const failure = new Error('Failed insert');
      const before = mounted.editor.getEditorState().toJSON();
      const unreadable = { op: 'insert', parent: noteOf(runtime.editorSession, 'note2').ref, get text(): string { throw failure; } } as const;
      let outcome: unknown = 'pending';
      const mutation = runtime.editorSession.notes.call([unreadable]);
      void mutation.then(() => { outcome = 'resolved'; }, (error: unknown) => { outcome = error; });
      await vi.waitFor(() => expect(outcome).toBe(failure));
      expect(errors).toEqual([failure]);
      expect(mounted.editor.getEditorState().toJSON()).toEqual(before);

      mounted.editor.update(() => $setSingleNoteDocument('first', 'Later edit'), { discrete: true });
      await expect(mutation).rejects.toBe(failure);
      expect((await noteOf(runtime.editorSession, 'first').read()).text).toBe('Later edit');
    });
  }

  it('refuses changes and withdraws change capabilities while the editor is read-only, keeping zoom', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({
      editor: remdo.editor,
      docId: remdo.getCollabDocId(),
    });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(() => runtime.dispose());
    await placeCaretAtNote(remdo, 'note2');
    setCanUndo(remdo.editor, true);
    remdo.editor.setEditable(false);
    onTestFinished(() => remdo.editor.setEditable(true));
    const note = noteOf(runtime.editorSession, 'note2');
    const dispatch = vi.spyOn(remdo.editor, 'dispatchCommand');
    dispatch.mockClear();
    const denied = { code: 'PERMISSION_DENIED' };

    expect(runtime.editorSession.focus.canToggleFold()).toBe(false);
    expect(runtime.editorSession.selection.canDelete()).toBe(false);
    expect(runtime.editorSession.history.canUndo()).toBe(false);
    expect((await note.read()).operations).toEqual(['read']);
    await expect(note.setFolded(true)).rejects.toMatchObject(denied);
    await expect(note.setChecked(true)).rejects.toMatchObject(denied);
    await expect(note.setListType('check', { dryRun: true })).rejects.toMatchObject(denied);
    await expect(noteOf(runtime.editorSession).insert({ text: '- new\n' })).rejects.toMatchObject(denied);
    runtime.editorSession.focus.toggleFold();
    runtime.editorSession.view.foldToLevel(1);
    runtime.editorSession.selection.toggleChecked({ noteId: 'note2' });
    runtime.editorSession.selection.indent();
    runtime.editorSession.selection.outdent();
    runtime.editorSession.selection.moveUp();
    runtime.editorSession.selection.moveDown();
    runtime.editorSession.selection.toggleChecked();
    runtime.editorSession.selection.delete();
    runtime.editorSession.history.undo();
    runtime.editorSession.history.redo();
    expect(dispatch).not.toHaveBeenCalled();
    expect(remdo).toMatchDocument('- note1\n- note2\n    - note3');

    await note.zoom();
    expect(dispatch).toHaveBeenCalledWith(ZOOM_TO_NOTE_COMMAND, { noteId: 'note2' });
  });

  it('notifies capability and document subscribers when editability changes', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({
      editor: remdo.editor,
      docId: remdo.getCollabDocId(),
    });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(() => runtime.dispose());
    await placeCaretAtNote(remdo, 'note2');
    const capabilities = vi.fn();
    const document = vi.fn();
    onTestFinished(runtime.editorSession.subscribeCapabilities(capabilities));
    onTestFinished(runtime.editorSession.subscribe(document));
    await flushObservations();
    capabilities.mockClear();
    document.mockClear();

    remdo.editor.setEditable(false);
    onTestFinished(() => remdo.editor.setEditable(true));
    await waitFor(() => expect(capabilities).toHaveBeenCalled());
    expect(document).toHaveBeenCalled();
    expect(runtime.editorSession.focus.canToggleFold()).toBe(false);
  });

  it('refuses calls and makes other operations inert after stop and dispose', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({
      editor: remdo.editor,
      docId: remdo.getCollabDocId(),
    });
    const stop = runtime.start();
    runtime.setSourceReady(true);
    await placeCaretAtNote(remdo, 'note2');
    runtime.editorSession.subscribeCapabilities(() => {});
    expect(runtime.editorSession.history.canUndo).not.toThrow();
    const dispatch = vi.spyOn(remdo.editor, 'dispatchCommand');
    dispatch.mockClear();

    stop();
    await expect(runtime.editorSession.search(SEARCH_ALL)).rejects.toThrow('not available');
    expect(runtime.editorSession.history.canUndo()).toBe(false);
    await expect(noteOf(runtime.editorSession, 'note2').setChecked(true)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await expect(noteOf(runtime.editorSession).insert({ text: '- new\n' })).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await expect(noteOf(runtime.editorSession, 'note2').setFolded(true)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await expect(noteOf(runtime.editorSession, 'note2').zoom()).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    runtime.editorSession.view.zoomOut();
    runtime.editorSession.view.foldToLevel(1);
    runtime.editorSession.selection.toggleChecked({ noteId: 'note2' });
    runtime.editorSession.selection.indent();
    runtime.editorSession.selection.outdent();
    runtime.editorSession.selection.moveUp();
    runtime.editorSession.selection.moveDown();
    runtime.editorSession.selection.toggleChecked();
    runtime.editorSession.selection.delete();
    runtime.editorSession.history.undo();
    runtime.editorSession.history.redo();
    expect(dispatch).not.toHaveBeenCalled();

    runtime.dispose();
    runtime.start();
    runtime.setSourceReady(true);
    await expect(runtime.editorSession.search(SEARCH_ALL)).rejects.toThrow('not available');
    runtime.editorSession.history.undo();
    expect(dispatch).not.toHaveBeenCalled();
  });

  describe('note insertion', () => {
    it('inserts Markdown fragments under a note and at the document end, giving their references', meta({ fixture: 'tree' }), async ({ remdo }) => {
      const editorSession = remdo.editorSession;

      const { results } = await editorSession.notes.call([
        { op: 'insert', parent: noteOf(editorSession, 'note1').ref, text: '- Summary\n    - [x] Done\n    - [ ] Open\n' },
        { op: 'insert', parent: noteOf(editorSession).ref, text: '- First\n- Second\n' },
      ]);

      expect(remdo).toMatchDocument('- note1\n    - Summary\n        - [x] Done\n        - [ ] Open\n- note2\n    - note3\n- First\n- Second');
      const texts = await Promise.all(results.map(({ refs }) => Promise.all(refs!.map(async (ref) => (await editorSession.notes.read(ref, { depth: 0 })).text))));
      expect(texts).toEqual([['Summary', 'Done', 'Open'], ['First', 'Second']]);
    });

    it('keeps the existing child list type, fold state, and caret', meta({ fixture: 'tree' }), async ({ remdo }) => {
      const editorSession = remdo.editorSession;
      const parent = noteOf(editorSession, 'note2');
      await parent.setListType('number');
      await parent.setFolded(true);
      await placeCaretAtNote(remdo, 'note1');

      await parent.insert({ text: '- added\n' });

      expect(remdo).toMatchDocument('- note1\n- note2\n    - folded:: true\n    1. note3\n    2. added');
      expect(remdo).toMatchSelection({ state: 'caret', note: 'note1' });
    });

    it('undoes a whole insertion at once', meta({ fixture: 'flat' }), async ({ remdo }) => {
      const editorSession = remdo.editorSession;
      await noteOf(editorSession, 'note1').insert({ text: '- parent\n    - child\n' });

      editorSession.history.undo();

      await waitFor(() => expect(remdo).toMatchDocument('- note1\n- note2\n- note3'));
    });

    it('refuses a missing parent or a fragment holding no note without changing the document', meta({ fixture: 'tree' }), async ({ remdo }) => {
      const editorSession = remdo.editorSession;
      const before = remdo.getEditorState();

      await expect(noteOf(editorSession, 'missing').insert({ text: '- orphan\n' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(noteOf(editorSession).insert({ text: '' })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });

      expect(remdo.getEditorState()).toEqual(before);
    });

    it('inserts, folds, and converts lists through an editor without browser plugins', async () => {
      const editor = createEditor(editorConfig);
      editor.update(() => $setSingleNoteDocument('rootnote', 'Root'), { discrete: true });
      const runtime = createLexicalEditorSessionRuntime({ editor, docId: 'headless' });
      runtime.start();
      runtime.setSourceReady(true);
      onTestFinished(runtime.dispose);
      const { notes, search } = runtime.editorSession;

      const { refs } = await noteOf(runtime.editorSession, 'rootnote').insert({ text: '- Parent\n    - Child\n' });
      const parentId = refs![0]!.slice('headless_'.length);

      const { flatResults } = await search({ ...SEARCH_ALL, query: 'Child' });
      expect(flatResults[0]!.path.map(({ id, text }) => [id === parentId, text]))
        .toEqual([[false, 'Root'], [true, 'Parent'], [false, 'Child']]);

      await notes.note(refs![0]!).setFolded(true);
      await notes.note(refs![0]!).setListType('number');
      expect(await foldedOf(runtime.editorSession, parentId)).toBe(true);
      expect((await notes.note(refs![0]!).read()).children!.map(({ marker }) => marker!.kind)).toEqual(['number']);
    });
  });
});
