import { waitFor } from '@testing-library/react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { meta, noteHandle, placeCaretAtNote } from '#tests';
import { createLexicalEditorSessionRuntime } from '#client/editor/note-sdk-adapters/lexical-editor-session';
import { createCollabPeer } from './_support/remdo-peers';

describe('editor session collaboration', () => {
  it('notifies of a remote move and reads the notes where it left them', meta({
    fixture: 'tree-list-types',
  }), async ({ remdo }) => {
    await remdo.waitForSynced();
    const peer = await createCollabPeer(remdo);
    await peer.waitForSynced();
    const listener = vi.fn();
    onTestFinished(remdo.editorSession.subscribe(listener));

    await placeCaretAtNote(peer, 'note2');
    peer.editorSession.selection.moveDown();

    await waitFor(async () => {
      const { children } = await noteHandle(remdo, 'note3').read();
      expect(children!.map(({ text, marker }) => [text, marker?.checkbox])).toEqual([['note2', true], ['note4', true]]);
      expect(listener).toHaveBeenCalled();
    });
    expect((await noteHandle(remdo, 'note1').read()).children).toEqual([]);
  });

  it('reads a remote note edit and includes it in the next search', meta({
    fixture: 'tree',
  }), async ({ remdo }) => {
    await remdo.updateNoteText('note2', 'edited before join');
    await remdo.waitForSynced();
    const peer = await createCollabPeer(remdo);
    await peer.waitForSynced();
    const runtime = createLexicalEditorSessionRuntime({
      editor: remdo.editor,
      docId: remdo.getCollabDocId(),
    });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(() => runtime.dispose());
    const note = runtime.editorSession.notes.note(`${runtime.editorSession.documentId}_note2`);
    const listener = vi.fn();
    runtime.editorSession.subscribe(listener);

    expect((await note.read()).text).toBe('edited before join');
    expect((await noteHandle(peer, 'note2').read()).text).toBe('edited before join');
    const options = { query: 'updated', limit: 10, childPreviewLimit: 2 };
    expect(await runtime.editorSession.search(options)).toEqual({ flatResults: [], hasMore: false });

    await peer.updateNoteText('note2', 'updated by peer');

    await waitFor(async () => {
      expect((await note.read()).text).toBe('updated by peer');
      expect(listener).toHaveBeenCalledOnce();
    });
    const { flatResults } = await runtime.editorSession.search(options);
    expect(flatResults.map(({ note }) => ({ id: note.id, text: note.text })))
      .toEqual([{ id: 'note2', text: 'updated by peer' }]);
  });

  it('reads changes a peer session calls and folds', meta({
    fixture: 'tree',
  }), async ({ remdo }) => {
    await remdo.waitForSynced();
    const peer = await createCollabPeer(remdo);
    await peer.waitForSynced();

    await noteHandle(peer, 'note2').setListType('number');
    peer.editorSession.view.toggleFold('note2');
    await noteHandle(peer, 'note2').setChecked(true);

    await waitFor(async () => {
      const note2 = await noteHandle(remdo, 'note2').read();
      expect(note2.checked).toBe(true);
      expect(note2.children!.map(({ marker, checked }) => [marker?.kind, checked])).toEqual([['number', true]]);
      expect(remdo.editorSession.view.getFolded('note2')).toBe(true);
    });
  });
});
