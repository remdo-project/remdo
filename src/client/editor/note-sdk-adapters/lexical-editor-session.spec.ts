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
import { IneligibleOperationError, NoteUnavailableError } from '#note-sdk';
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
} from '#client/editor/foundation/commands';
import { $isNoteFolded, $setNoteFolded } from '#client/editor/outline/fold-state';
import { $requireRootContentList } from '#client/editor/outline/schema';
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

  it('returns false for editor-session and note capabilities while their source is unavailable', meta({ fixture: 'flat' }), ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
    onTestFinished(runtime.dispose);
    const { editorSession } = runtime;
    const note = editorSession.noteRef('note1');
    const reads = [
      editorSession.focus.canToggleFold, editorSession.selection.canDelete, editorSession.history.canUndo, editorSession.history.canRedo,
      note.canToggleFold, note.canToggleChecked, note.canSetChildListType,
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
    const note = runtime.editorSession.noteRef('note2');
    for (const read of [note.canToggleFold, note.canToggleChecked, note.canSetChildListType]) {
      expect(read).toThrow(failure);
    }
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
    await waitFor(() => expect(runtime.editorSession.noteRef('note2').getFolded()).toBe(true));
  });

  it('reads the document root list type', meta({ fixture: 'tree-ordered-root' }), ({ remdo }) => {
    expect(remdo.editorSession.root.content.getChildListType()).toBe('number');
  });

  it('reads parent references past bodies and returns the root for top-level notes', meta({ fixture: 'tree-list-types' }), async ({ remdo }) => {
    await remdo.mutate(() => {
      $addNoteBody($getNoteByText('note1')).append($createTextNode('Parent details'));
    });
    const { editorSession } = remdo;
    const parent = editorSession.noteRef('note2').getParent();

    expect(parent.getChildren().map((note) => note.getId())).toEqual(['note2']);
    expect(parent.getChildListType()).toBe('number');
    expect(editorSession.noteRef('note1').getParent()).toBe(editorSession.root.content);
    expect(editorSession.noteRef('missing').getParent).toThrow(NoteUnavailableError);
  });

  it('observes a change of parent while a retained parent reference keeps its identity', meta({ fixture: 'tree-list-types' }), async ({ remdo }) => {
    const { editorSession } = remdo;
    const note = editorSession.noteRef('note2');
    const previousParent = note.getParent();
    const listener = vi.fn();
    onTestFinished(note.subscribe(listener));

    await placeCaretAtNote(remdo, 'note2');
    editorSession.selection.moveDown();

    await waitFor(() => expect(listener).toHaveBeenCalledOnce());
    expect(note.getParent().getChildren().map((child) => child.getId())).toEqual(['note2', 'note4']);
    expect(note.getParent().getChildListType()).toBe('check');
    expect(previousParent.getChildren()).toEqual([]);

    editorSession.selection.outdent();
    await waitFor(() => expect(listener).toHaveBeenCalledTimes(2));
    expect(note.getParent()).toBe(editorSession.root.content);
  });

  it('reads addressed-note values without subscribing', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({
      editor: remdo.editor,
      docId: remdo.getCollabDocId(),
    });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(() => runtime.dispose());

    const note = runtime.editorSession.noteRef('note2');

    expect(note.getText()).toBe('note2');
    expect(note.getBody()).toBeNull();
    expect(note.getFolded()).toBe(false);

    await remdo.mutate(() => {
      $addNoteBody($getNoteByText('note2')).append($createTextNode('details'));
    });
    expect(note.getText()).toBe('note2');
    expect(note.getBody()).toBe('details');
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

  it('re-resolves a stable note ID after editor-state replacement', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({
      editor: remdo.editor,
      docId: remdo.getCollabDocId(),
    });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(() => runtime.dispose());
    const note = runtime.editorSession.noteRef('note2');

    const serialized = remdo.getEditorState();
    const replacement = remdo.editor.parseEditorState(JSON.stringify(serialized));
    remdo.editor.setEditorState(replacement);
    await note.toggleFold();
    await note.setChildListType('number');
    expect(note.getChildListType()).toBe('number');
    await note.toggleChecked();
    expect(note.getChecked()).toBe(true);

    expect(note.getFolded()).toBe(true);
    expect(remdo.editor.read(() => $isNoteFolded($getNoteByText('note2')))).toBe(true);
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

  it('delegates semantic operations and rejects ineligible addressed folding', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({
      editor: remdo.editor,
      docId: remdo.getCollabDocId(),
    });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(() => runtime.dispose());

    await placeCaretAtNote(remdo, 'note5');
    runtime.editorSession.selection.toggleChecked();
    await waitFor(() => {
      expect(remdo.editor.read(() => $getNoteChecked($getNoteByText('note5')))).toBe(true);
    });

    await runtime.editorSession.noteRef('note6').toggleFold();
    await expect(runtime.editorSession.noteRef('note7').toggleFold()).rejects.toThrow(IneligibleOperationError);
    await expect(runtime.editorSession.noteRef('missing').toggleFold()).rejects.toThrow(NoteUnavailableError);
    expect(runtime.editorSession.noteRef('note6').getFolded()).toBe(true);
    expect(runtime.editorSession.noteRef('note7').getFolded()).toBe(false);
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

  it('reads committed addressed-note values immediately after an awaited mutation', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({
      editor: remdo.editor,
      docId: remdo.getCollabDocId(),
    });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(() => runtime.dispose());

    const note = runtime.editorSession.noteRef('note2');
    expect(note.getId()).toBe('note2');
    expect(note.getText()).toBe('note2');
    expect(note.getFolded()).toBe(false);
    const missing = runtime.editorSession.noteRef('missing');
    expect(missing.getText).toThrow(NoteUnavailableError);
    expect(missing.getFolded).toThrow(NoteUnavailableError);
    expect(missing.getId()).toBe('missing');
    for (const read of [missing.canToggleFold, missing.canToggleChecked, missing.canSetChildListType]) {
      expect(read()).toBe(false);
    }

    await note.toggleFold();

    expect(note.getFolded()).toBe(true);
    expect(remdo.editor.read(() => $isNoteFolded($getNoteByText('note2')))).toBe(true);
  });

  it('notifies an addressed-note subscriber only when that note changes', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({
      editor: remdo.editor,
      docId: remdo.getCollabDocId(),
    });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(() => runtime.dispose());
    const note = runtime.editorSession.noteRef('note2');
    const listener = vi.fn();
    onTestFinished(note.subscribe(listener));

    expect(note.getText()).toBe('note2');
    expect(listener).not.toHaveBeenCalled();

    await remdo.updateNoteText('note1', 'unrelated');
    await flushObservations();
    expect(listener).not.toHaveBeenCalled();

    await remdo.updateNoteText('note2', 'changed');
    await waitFor(() => {
      expect(note.getText()).toBe('changed');
      expect(listener).toHaveBeenCalledOnce();
    });

    listener.mockClear();
    await remdo.mutate(() => {
      $setNoteFolded($getNoteById('note2'), true);
    });
    await waitFor(() => {
      expect(note.getFolded()).toBe(true);
      expect(listener).toHaveBeenCalledOnce();
    });

    listener.mockClear();
    await remdo.mutate(() => {
      $addNoteBody($getNoteById('note2')).append($createTextNode('details'));
    });
    await waitFor(() => {
      expect(note.getBody()).toBe('details');
      expect(listener).toHaveBeenCalledOnce();
    });
  });

  it('keeps later subscriptions active when an earlier cleanup is repeated', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const note = remdo.editorSession.noteRef('note2');
    const unsubscribe = note.subscribe(() => {});
    onTestFinished(unsubscribe);
    unsubscribe();
    const listener = vi.fn();
    onTestFinished(note.subscribe(listener));
    unsubscribe();

    await remdo.updateNoteText('note2', 'changed');
    await flushObservations();

    expect(listener).toHaveBeenCalledOnce();
  });

  it('independently releases subscriptions using the same callback and note ID', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const listener = vi.fn();
    const unsubscribe = remdo.editorSession.noteRef('note2').subscribe(listener);
    onTestFinished(unsubscribe);
    onTestFinished(remdo.editorSession.noteRef('note2').subscribe(listener));
    unsubscribe();

    await remdo.updateNoteText('note2', 'changed');
    await flushObservations();

    expect(listener).toHaveBeenCalledOnce();
  });

  it('keeps addressed eligibility and edits independent of the view', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const note = remdo.editorSession.noteRef('note2');
    const listener = vi.fn();
    onTestFinished(note.subscribe(listener));
    onTestFinished(() => setViewRoot(remdo.editor, null));

    setViewRoot(remdo.editor, getNoteKey(remdo, 'note2'));
    await flushObservations();
    expect(listener).not.toHaveBeenCalled();
    expect(note.canToggleFold()).toBe(true);
    await note.toggleFold();
    expect(note.getFolded()).toBe(true);
  });

  it('edits addressed notes outside the zoom boundary while selection toggling stays inside', meta({ fixture: 'tree-complex', viewProps: { zoomNoteId: 'note2' } }), async ({ remdo }) => {
    const editorSession = remdo.editorSession;
    await editorSession.noteRef('note6').toggleFold();
    expect(editorSession.noteRef('note6').getFolded()).toBe(true);
    await editorSession.noteRef('note1').setChildListType('number');
    expect(editorSession.noteRef('note1').getChildListType()).toBe('number');
    await editorSession.noteRef('note5').toggleChecked();
    expect(editorSession.noteRef('note5').getChecked()).toBe(true);

    editorSession.selection.toggleChecked({ noteId: 'note6' });
    await flushObservations();
    expect(editorSession.noteRef('note6').getChecked()).toBe(false);
  });

  it('allows addressed edits on the zoom root and its descendants', meta({ fixture: 'tree-complex', viewProps: { zoomNoteId: 'note1' } }), async ({ remdo }) => {
    const editorSession = remdo.editorSession;
    await editorSession.noteRef('note1').setChildListType('number');
    expect(editorSession.noteRef('note1').getChildListType()).toBe('number');

    await editorSession.noteRef('note2').toggleFold();
    expect(editorSession.noteRef('note2').getFolded()).toBe(true);
    await editorSession.noteRef('note3').toggleChecked();
    expect(editorSession.noteRef('note3').getChecked()).toBe(true);

    await editorSession.noteRef('note1').toggleChecked();
    expect(['note1', 'note2', 'note3', 'note4', 'note5', 'note6', 'note7']
      .map((id) => editorSession.noteRef(id).getChecked()))
      .toEqual([true, true, true, true, false, false, false]);
  });

  it('zooms by stable note ID and applies fold levels within the current view', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
    const editorSession = remdo.editorSession;
    editorSession.noteRef('note2').zoom();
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
    await waitFor(() => expect(editorSession.noteRef('note2').getFolded()).toBe(true));
    expect(editorSession.noteRef('note1').getFolded()).toBe(false);
    expect(editorSession.noteRef('note6').getFolded()).toBe(false);

    editorSession.view.foldToLevel(0);
    await waitFor(() => expect(editorSession.noteRef('note2').getFolded()).toBe(false));
    editorSession.noteRef('note6').zoom();
    await waitFor(() => {
      expect(remdo.editor.read(() => $resolveViewRoot(remdo.editor)?.getKey())).toBe(getNoteKey(remdo, 'note6'));
    });
    editorSession.noteRef('missing').zoom();
    expect(remdo.editor.read(() => $resolveViewRoot(remdo.editor)?.getKey())).toBe(getNoteKey(remdo, 'note6'));
  });

  it('distinguishes an addressed subtree from selection-aware checked targeting', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
    const editorSession = remdo.editorSession;
    await selectNoteRange(remdo, 'note2', 'note4');
    await editorSession.noteRef('note6').toggleChecked();
    expect(['note2', 'note3', 'note4', 'note6', 'note7'].map((id) => editorSession.noteRef(id).getChecked()))
      .toEqual([false, false, false, true, true]);

    // An addressed operation never widens to other selected notes.
    await editorSession.noteRef('note3').toggleChecked();
    expect(['note1', 'note2', 'note3', 'note4', 'note5'].map((id) => editorSession.noteRef(id).getChecked()))
      .toEqual([false, false, true, false, false]);

    editorSession.selection.toggleChecked({ noteId: 'note3' });
    await waitFor(() => {
      expect(['note1', 'note2', 'note3', 'note4', 'note5'].map((id) => editorSession.noteRef(id).getChecked()))
        .toEqual([false, true, true, true, false]);
    });
    editorSession.selection.toggleChecked({ noteId: 'note6' });
    await waitFor(() => {
      expect(['note2', 'note3', 'note4', 'note6', 'note7'].map((id) => editorSession.noteRef(id).getChecked()))
        .toEqual([true, true, true, false, false]);
    });
    // Completing note2 folded it around the selected note3.
    expect(remdo).toMatchSelection({ state: 'caret', note: 'note2' });
  });

  it('converts only the addressed child list and preserves checked state and deeper lists', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
    const editorSession = remdo.editorSession;
    const parent = editorSession.noteRef('note1');
    const listener = vi.fn();
    onTestFinished(parent.subscribe(listener));
    await editorSession.noteRef('note3').toggleChecked();
    await placeCaretAtNote(remdo, 'note6');
    const deeper = editorSession.noteRef('note2').getChildListType();

    await parent.setChildListType('number');
    expect(parent.getChildListType()).toBe('number');
    expect(editorSession.noteRef('note2').getChildListType()).toBe(deeper);
    expect(editorSession.noteRef('note6').getChildListType()).toBe('bullet');
    expect(editorSession.noteRef('note3').getChecked()).toBe(true);
    expect(remdo).toMatchSelection({ state: 'caret', note: 'note6' });
    await waitFor(() => expect(listener).toHaveBeenCalledOnce());

    await expect(editorSession.noteRef('note3').setChildListType('check')).rejects.toThrow(IneligibleOperationError);
    expect(editorSession.noteRef('note3').getChildListType()).toBeNull();
    expect(editorSession.noteRef('note3').canSetChildListType()).toBe(false);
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
    const parent = editorSession.noteRef('q');

    const before = remdo.getEditorState();
    // g would be a heading under a list item.
    await expect(editorSession.noteRef('p').setChildListType('bullet')).rejects.toThrow(IneligibleOperationError);
    expect(remdo.getEditorState()).toEqual(before);

    await parent.setChildListType('number');
    expect(parent.getChildListType()).toBe('number');
    const converted = remdo.getEditorState();
    await parent.setChildListType('number');
    expect(remdo.getEditorState()).toEqual(converted);
    editorSession.history.undo();
    await waitFor(() => expect(parent.getChildListType()).toBe('bullet'));
  });

  it('changes only the converted notes', meta({ document: '- a\n- p\n    - x\n    - y\n- b\n    - c' }), async ({ remdo }) => {
    const editorSession = remdo.editorSession;
    await placeCaretAtNote(remdo, 'a');
    await typeText(remdo, ' ');
    await remdo.mutate(() => {
      $addNoteBody($getNoteById('a')).append($createTextNode('details'));
    });
    await editorSession.noteRef('b').toggleChecked();
    await editorSession.noteRef('b').toggleFold();
    const dirty: string[] = [];
    onTestFinished(remdo.editor.registerUpdateListener(({ dirtyElements, dirtyLeaves, editorState }) => {
      editorState.read(() => {
        for (const key of [...dirtyElements.keys(), ...dirtyLeaves]) {
          const node = $getNodeByKey(key);
          dirty.push($isListItemNode(node) ? $getNoteId(node) ?? 'wrapper' : node?.getType() ?? key);
        }
      });
    }));

    await editorSession.noteRef('p').setChildListType('number');

    // The lists and the item wrapping p's children are dirty only as the converted notes' ancestors.
    expect(dirty.toSorted()).toEqual(['list', 'list', 'root', 'wrapper', 'x', 'y']);
    expect(editorSession.noteRef('b').getFolded()).toBe(true);
  });

  it('toggles checked at once, changing only the toggled notes, and refuses what the text format can\'t hold', meta({ document: '- a\n- p\n    - x\n        - y\n- r\n    - s' }), async ({ remdo }) => {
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

    await editorSession.noteRef('p').toggleChecked();
    stopListening();

    expect(['p', 'x', 'y'].map((id) => editorSession.noteRef(id).getChecked())).toEqual([true, true, true]);
    // Their text nodes stay as they were, only the notes and their ancestors dirty.
    expect(dirty.toSorted()).toEqual(['list', 'list', 'list', 'p', 'root', 'wrapper', 'wrapper', 'x', 'y']);
    expect(remdo).toMatchSelection({ state: 'caret', note: 'a' });
    editorSession.history.undo();
    await waitFor(() => expect(['p', 'x', 'y'].map((id) => editorSession.noteRef(id).getChecked())).toEqual([false, false, false]));

    // s would be checked with no text to strike through.
    const eligibility: boolean[] = [];
    const unsubscribe = editorSession.noteRef('r').subscribe(() => eligibility.push(editorSession.noteRef('r').canToggleChecked()));
    onTestFinished(unsubscribe);
    await remdo.mutate(() => ($getNoteById('s').getFirstChildOrThrow() as TextNode).remove());
    await waitFor(() => expect(eligibility).toEqual([false]));
    const before = remdo.getEditorState();
    await expect(editorSession.noteRef('r').toggleChecked()).rejects.toThrow(IneligibleOperationError);
    expect(remdo.getEditorState()).toEqual(before);
  });

  it('notifies on checked-state changes and disappearance, with identifiable missing-note reads', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const note = remdo.editorSession.noteRef('note2');
    const listener = vi.fn();
    onTestFinished(note.subscribe(listener));
    await note.toggleChecked();
    await waitFor(() => expect(listener).toHaveBeenCalledOnce());
    expect(note.getChecked()).toBe(true);

    await placeCaretAtNote(remdo, 'note2');
    remdo.editorSession.selection.delete();
    await waitFor(() => expect(listener).toHaveBeenCalledTimes(2));
    for (const read of [note.getParent, note.getText, note.getFolded, note.getChecked, note.getChildListType]) {
      expect(read).toThrow(NoteUnavailableError);
    }
    for (const read of [note.canToggleFold, note.canToggleChecked, note.canSetChildListType]) {
      expect(read()).toBe(false);
    }
    const afterDeletion = remdo.getEditorState();
    await expect(note.toggleChecked()).rejects.toThrow(IneligibleOperationError);
    await expect(note.setChildListType('check')).rejects.toThrow(IneligibleOperationError);
    remdo.editorSession.selection.toggleChecked({ noteId: 'note2' });
    expect(remdo.getEditorState()).toEqual(afterDeletion);
  });

  it('notifies when the source becomes unavailable and readable again', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
    onTestFinished(runtime.dispose);
    const note = runtime.editorSession.noteRef('note2');
    expect(note.getText).toThrow(NoteUnavailableError);
    expect(note.getParent).toThrow(NoteUnavailableError);
    const stop = runtime.start();
    expect(note.getText).toThrow(NoteUnavailableError);
    runtime.setSourceReady(true);
    const listener = vi.fn();
    onTestFinished(note.subscribe(listener));
    expect(note.getText()).toBe('note2');

    runtime.setSourceReady(false);
    expect(listener).toHaveBeenCalledOnce();
    expect(note.getText).toThrow(NoteUnavailableError);
    expect(note.getParent).toThrow(NoteUnavailableError);
    await expect(note.toggleFold()).rejects.toThrow(IneligibleOperationError);
    await expect(note.toggleChecked()).rejects.toThrow(IneligibleOperationError);
    await expect(note.setChildListType('check')).rejects.toThrow(IneligibleOperationError);
    runtime.setSourceReady(true);
    await waitFor(() => expect(listener).toHaveBeenCalledTimes(2));
    expect(note.getFolded()).toBe(false);
    expect(note.getChecked()).toBe(false);
    expect(note.getChildListType()).toBe('bullet');
    expect(note.getParent()).toBe(runtime.editorSession.root.content);
    stop();
    expect(note.getText).toThrow(NoteUnavailableError);
    expect(note.getParent).toThrow(NoteUnavailableError);
  });

  it('keeps a retained reference observable through deletion and undo until cleanup', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(runtime.dispose);
    const note = runtime.editorSession.noteRef('note2');
    const observed: (string | undefined)[] = [];
    const eligibility: boolean[] = [];
    const unsubscribe = note.subscribe(() => {
      eligibility.push(note.canToggleChecked());
      try {
        observed.push(note.getText());
      } catch (error) {
        if (!(error instanceof NoteUnavailableError)) throw error;
        observed.push(undefined);
      }
    });
    onTestFinished(unsubscribe);

    await placeCaretAtNote(remdo, 'note2');
    runtime.editorSession.selection.delete();
    await waitFor(() => expect(observed).toEqual([undefined]));
    expect(eligibility).toEqual([false]);
    expect(note.getText).toThrow(NoteUnavailableError);
    expect(note.getParent).toThrow(NoteUnavailableError);

    runtime.editorSession.history.undo();
    await waitFor(() => expect(observed).toEqual([undefined, 'note2']));
    expect(eligibility).toEqual([false, true]);
    expect(note.getText()).toBe('note2');
    expect(note.getParent()).toBe(runtime.editorSession.root.content);

    await remdo.updateNoteText('note2', 'restored note');
    await waitFor(() => expect(observed).toEqual([undefined, 'note2', 'restored note']));

    unsubscribe();
    await remdo.updateNoteText('note2', 'after cleanup');
    await flushObservations();
    expect(note.getText()).toBe('after cleanup');
    expect(observed).toEqual([undefined, 'note2', 'restored note']);

    runtime.dispose();
    expect(note.getId()).toBe('note2');
    expect(note.getText).toThrow(NoteUnavailableError);
    expect(note.getParent).toThrow(NoteUnavailableError);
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

  it('allows a subscriber to invoke a fresh SDK mutation after publication', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({
      editor: remdo.editor,
      docId: remdo.getCollabDocId(),
    });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(() => runtime.dispose());
    let armed = false;
    const listener = vi.fn(() => {
      if (armed) {
        armed = false;
        void runtime.editorSession.noteRef('note2').toggleFold();
      }
    });
    runtime.editorSession.noteRef('note1').subscribe(listener);
    armed = true;

    await placeCaretAtNote(remdo, 'note1');
    await typeText(remdo, '!');

    await waitFor(() => {
      expect(runtime.editorSession.noteRef('note2').getFolded()).toBe(true);
    });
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
    await expect(runtime.editorSession.noteRef('note1').toggleFold()).rejects.toThrow(IneligibleOperationError);
    expect(runtime.editorSession.root.content.getChildren).toThrow(NoteUnavailableError);
    expect(runtime.editorSession.root.content.getChildListType).toThrow(NoteUnavailableError);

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

  it('surfaces invalid source state and reads a later valid state', meta({
    expectedConsoleIssues: ['runtime.invariant Root must contain exactly one top-level list node'],
  }), async () => {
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
    const note = runtime.editorSession.noteRef('first');
    const observed: unknown[] = [];
    const unsubscribe = note.subscribe(() => {
      try {
        observed.push(note.getText());
      } catch (error) {
        observed.push(error);
      }
    });
    onTestFinished(unsubscribe);

    mounted.editor.update(() => $getRoot().clear(), { discrete: true });
    await expect(runtime.editorSession.search(SEARCH_ALL)).rejects.toThrow('Missing document root list');
    await waitFor(() => {
      expect(observed.at(-1)).toEqual(expect.objectContaining({
        message: 'Outline schema invariant: Root must contain exactly one top-level list node',
      }));
      expect(observed.at(-1)).not.toBeInstanceOf(NoteUnavailableError);
    });

    mounted.editor.update(() => $setSingleNoteDocument('first', 'First'), { discrete: true });
    await waitFor(() => expect(observed.at(-1)).toBe('First'));
    expect((await runtime.editorSession.search(SEARCH_ALL)).flatResults[0]!.note.text).toBe('First');
    unsubscribe();
  });

  it('observes recovery when subscribed during a read failure', meta({
    expectedConsoleIssues: ['runtime.invariant Root must contain exactly one top-level list node'],
  }), async () => {
    const mounted = createMountedLexicalEditor({
      namespace: 'editor-session-subscribe-recovery',
      nodes: editorNodes,
      onError: (error) => { throw error; },
    });
    onTestFinished(mounted.dispose);
    mounted.editor.update(() => $setSingleNoteDocument('first', 'First'), { discrete: true });
    const runtime = createLexicalEditorSessionRuntime({ editor: mounted.editor, docId: 'document' });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(runtime.dispose);
    const note = runtime.editorSession.noteRef('first');
    mounted.editor.update(() => $getRoot().clear(), { discrete: true });

    const recovered: string[] = [];
    onTestFinished(note.subscribe(() => recovered.push(note.getText())));
    expect(note.getText).toThrow('Root must contain exactly one top-level list node');

    mounted.editor.update(() => $setSingleNoteDocument('first', 'First'), { discrete: true });
    await waitFor(() => expect(recovered).toEqual(['First']));
  });

  for (const rethrow of [false, true]) {
    it(`rejects failed addressed operations when the host rethrows: ${rethrow}`, meta({ fixture: 'tree' }), async ({ remdo }) => {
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
      const failure = new Error('Failed append');
      const before = mounted.editor.getEditorState().toJSON();
      const unreadable = { get text(): string { throw failure; } };
      let outcome: unknown = 'pending';
      const mutation = runtime.editorSession.noteRef('note2').appendChildren([unreadable]);
      void mutation.then(() => { outcome = 'resolved'; }, (error: unknown) => { outcome = error; });
      await flushObservations();
      expect(outcome).toBe(failure);
      expect(errors).toEqual([failure]);
      expect(mounted.editor.getEditorState().toJSON()).toEqual(before);

      mounted.editor.update(() => $setSingleNoteDocument('first', 'Later edit'), { discrete: true });
      await expect(mutation).rejects.toBe(failure);
      expect(runtime.editorSession.noteRef('first').getText()).toBe('Later edit');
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
    const note = runtime.editorSession.noteRef('note2');
    const dispatch = vi.spyOn(remdo.editor, 'dispatchCommand');
    dispatch.mockClear();

    expect(runtime.editorSession.focus.canToggleFold()).toBe(false);
    expect(runtime.editorSession.selection.canDelete()).toBe(false);
    expect(runtime.editorSession.history.canUndo()).toBe(false);
    expect(note.canToggleFold()).toBe(false);
    expect(note.canToggleChecked()).toBe(false);
    expect(note.canSetChildListType()).toBe(false);
    expect(note.getChildListTypeChanges()).toEqual([]);
    await expect(note.toggleFold()).rejects.toThrow(IneligibleOperationError);
    await expect(note.toggleChecked()).rejects.toThrow(IneligibleOperationError);
    await expect(note.setChildListType('check')).rejects.toThrow(IneligibleOperationError);
    await expect(runtime.editorSession.root.content.appendChildren([{ text: 'new' }])).rejects.toThrow(IneligibleOperationError);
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
    expect(remdo).toMatchOutline('- note1\n- note2\n    - note3');

    note.zoom();
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('notifies capability and addressed-note subscribers when editability changes', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({
      editor: remdo.editor,
      docId: remdo.getCollabDocId(),
    });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(() => runtime.dispose());
    await placeCaretAtNote(remdo, 'note2');
    const capabilities = vi.fn();
    const addressed = vi.fn();
    onTestFinished(runtime.editorSession.subscribeCapabilities(capabilities));
    onTestFinished(runtime.editorSession.noteRef('note2').subscribe(addressed));
    await flushObservations();
    capabilities.mockClear();
    addressed.mockClear();

    remdo.editor.setEditable(false);
    onTestFinished(() => remdo.editor.setEditable(true));
    await waitFor(() => expect(capabilities).toHaveBeenCalled());
    expect(addressed).toHaveBeenCalled();
    expect(runtime.editorSession.focus.canToggleFold()).toBe(false);
    expect(runtime.editorSession.noteRef('note2').canToggleFold()).toBe(false);
  });

  it('rejects addressed operations and makes others inert after stop and dispose', meta({ fixture: 'tree' }), async ({ remdo }) => {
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
    await expect(runtime.editorSession.noteRef('note2').toggleFold()).rejects.toThrow(IneligibleOperationError);
    await expect(runtime.editorSession.noteRef('note2').toggleChecked()).rejects.toThrow(IneligibleOperationError);
    await expect(runtime.editorSession.noteRef('note2').setChildListType('check')).rejects.toThrow(IneligibleOperationError);
    await expect(runtime.editorSession.root.content.appendChildren([{ text: 'new' }])).rejects.toThrow(IneligibleOperationError);
    runtime.editorSession.noteRef('note2').zoom();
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
    it('appends a described subtree under a parent and at the document end', meta({ fixture: 'tree' }), async ({ remdo }) => {
      const editorSession = remdo.editorSession;
      const [summary] = await editorSession.noteRef('note1').appendChildren([{
        text: 'Summary',
        childListType: 'check',
        children: [{ text: 'Done', checked: true }, { text: 'Open' }],
      }]);
      const [first, second] = await editorSession.root.content.appendChildren([{ text: 'First' }, { text: 'Second' }]);

      expect(remdo).toMatchOutline(`
        - note1
            - Summary
                - [x] Done
                - Open
        - note2
            - note3
        - First
        - Second
      `);
      expect(editorSession.noteRef('note1').getChildListType()).toBe('bullet');
      expect(editorSession.noteRef(summary!).getChildListType()).toBe('check');
      expect(editorSession.root.content.getChildren().map((note) => note.getId())).toEqual(['note1', 'note2', first, second]);
      expect(editorSession.noteRef(summary!).getChildren().map((note) => note.getText())).toEqual(['Done', 'Open']);
    });

    it('replaces an empty document placeholder with appended top-level notes', meta({ fixture: 'flat' }), async ({ remdo }) => {
      await remdo.mutate(() => $setSingleNoteDocument('blank', ''));
      await placeCaretAtNote(remdo, { id: 'blank' });

      const [first, second] = await remdo.editorSession.root.content.appendChildren([{ text: 'First' }, { text: 'Second' }]);

      expect(remdo).toMatchOutline(`
        - First
        - Second
      `);
      expect(remdo.editorSession.root.content.getChildren().map((note) => note.getId())).toEqual([first, second]);
      expect(remdo).toMatchSelection({ state: 'caret', note: first! });
    });

    it('replaces a placeholder together with its empty child list in a headless editor', async () => {
      const editor = createEditor(editorConfig);
      editor.update(() => {
        $getRoot().clear().append($createListNode('bullet').append(
          $createNote('blank', ''),
          $createListItemNode().append($createListNode('bullet')),
        ));
      }, { discrete: true });
      const runtime = createLexicalEditorSessionRuntime({ editor, docId: 'headless' });
      runtime.start();
      runtime.setSourceReady(true);
      onTestFinished(runtime.dispose);

      const [first] = await runtime.editorSession.root.content.appendChildren([{ text: 'First' }]);

      expect(editor.getEditorState().read(() => $requireRootContentList().getChildren().map((item) => item.getTextContent())))
        .toEqual(['First']);
      expect(runtime.editorSession.root.content.getChildren().map((note) => note.getId())).toEqual([first]);
    });

    it('keeps a sole empty note that has a body or receives the append', meta({ fixture: 'flat' }), async ({ remdo }) => {
      await remdo.mutate(() => $setSingleNoteDocument('blank', ''));
      const [child] = await remdo.editorSession.noteRef('blank').appendChildren([{ text: 'Child' }]);
      expect(remdo).toMatchOutline(`
        -
            - id:: blank
            - Child
      `);
      expect(remdo.editorSession.noteRef('blank').getChildren().map((note) => note.getId())).toEqual([child]);

      await remdo.mutate(() => {
        $setSingleNoteDocument('blank', '');
        $addNoteBody($getNoteById('blank')).append($createTextNode('details'));
      });
      const [appended] = await remdo.editorSession.root.content.appendChildren([{ text: 'Appended' }]);
      expect(remdo.editorSession.root.content.getChildren().map((note) => note.getId())).toEqual(['blank', appended]);
    });

    it('notifies a subscriber of the parent when its children change', meta({ fixture: 'tree' }), async ({ remdo }) => {
      const parent = remdo.editorSession.noteRef('note2');
      const listener = vi.fn();
      onTestFinished(parent.subscribe(listener));

      await parent.appendChildren([{ text: 'added' }]);

      await waitFor(() => expect(listener).toHaveBeenCalledOnce());
      expect(parent.getChildren().map((note) => note.getText())).toEqual(['note3', 'added']);
    });

    it('keeps the existing child list type, fold state, and caret', meta({ fixture: 'tree' }), async ({ remdo }) => {
      const editorSession = remdo.editorSession;
      const parent = editorSession.noteRef('note2');
      await parent.setChildListType('number');
      await parent.toggleFold();
      await placeCaretAtNote(remdo, 'note1');

      await parent.appendChildren([{ text: 'added' }]);

      expect(parent.getChildListType()).toBe('number');
      expect(parent.getFolded()).toBe(true);
      expect(remdo).toMatchSelection({ state: 'caret', note: 'note1' });
    });

    it('undoes a whole insertion at once', meta({ fixture: 'flat' }), async ({ remdo }) => {
      const editorSession = remdo.editorSession;
      await editorSession.noteRef('note1').appendChildren([{ text: 'parent', children: [{ text: 'child' }] }]);

      editorSession.history.undo();

      await waitFor(() => expect(remdo).toMatchOutline(`
        - note1
        - note2
        - note3
      `));
    });

    it('rejects an unavailable parent or line break without changing the document', meta({ fixture: 'tree' }), async ({ remdo }) => {
      const editorSession = remdo.editorSession;
      const before = remdo.getEditorState();

      await expect(editorSession.noteRef('missing').appendChildren([{ text: 'orphan' }]))
        .rejects.toThrow(IneligibleOperationError);
      await expect(editorSession.root.content.appendChildren([{ text: 'valid', children: [{ text: 'two\nlines' }] }]))
        .rejects.toThrow(IneligibleOperationError);
      await expect(editorSession.noteRef('note1').appendChildren([])).resolves.toEqual([]);

      expect(remdo.getEditorState()).toEqual(before);
    });

    it('appends, folds, and converts lists through an editor without browser plugins', async () => {
      const editor = createEditor(editorConfig);
      editor.update(() => $setSingleNoteDocument('rootnote', 'Root'), { discrete: true });
      const runtime = createLexicalEditorSessionRuntime({ editor, docId: 'headless' });
      runtime.start();
      runtime.setSourceReady(true);
      onTestFinished(runtime.dispose);

      const [parent] = await runtime.editorSession.noteRef('rootnote').appendChildren([
        { text: 'Parent', children: [{ text: 'Child' }] },
      ]);

      const { flatResults } = await runtime.editorSession.search({ ...SEARCH_ALL, query: 'Child' });
      expect(flatResults[0]!.path.map(({ id, text }) => [id === parent, text]))
        .toEqual([[false, 'Root'], [true, 'Parent'], [false, 'Child']]);

      const parentNote = runtime.editorSession.noteRef(parent!);
      await parentNote.toggleFold();
      await parentNote.setChildListType('number');
      expect(parentNote.getFolded()).toBe(true);
      expect(parentNote.getChildListType()).toBe('number');
    });
  });
});
