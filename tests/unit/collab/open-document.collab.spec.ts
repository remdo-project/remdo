import { waitFor } from '@testing-library/react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { meta, placeCaretAtNote } from '#tests';
import { createLexicalOpenDocumentRuntime } from '#client/editor/note-sdk-adapters/lexical-open-document';
import { createCollabPeer } from './_support/remdo-peers';

describe('open document collaboration', () => {
  it('observes a remote parent change without retargeting a retained parent reference', meta({
    collabDocId: 'sdkRemoteParent',
    fixture: 'tree-list-types',
  }), async ({ remdo }) => {
    await remdo.waitForSynced();
    const peer = await createCollabPeer(remdo);
    await peer.waitForSynced();
    const note = remdo.openDocument.noteRef('note2');
    const previousParent = note.getParent();
    const listener = vi.fn();
    onTestFinished(note.subscribe(listener));

    await placeCaretAtNote(peer, 'note2');
    peer.openDocument.selection.moveDown();

    await waitFor(() => {
      expect(note.getParent().getChildren().map((child) => child.getId())).toEqual(['note2', 'note4']);
      expect(listener).toHaveBeenCalled();
    });
    expect(note.getParent().getChildListType()).toBe('check');
    expect(previousParent.getChildren()).toEqual([]);
  });

  it('observes a remote note edit and includes it in the next search', meta({
    collabDocId: 'sdkRemoteEdit',
    fixture: 'tree',
  }), async ({ remdo }) => {
    await remdo.updateNoteText('note2', 'edited before join');
    await remdo.waitForSynced();
    const peer = await createCollabPeer(remdo);
    await peer.waitForSynced();
    const runtime = createLexicalOpenDocumentRuntime({
      editor: remdo.editor,
      docId: remdo.getCollabDocId(),
    });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(() => runtime.dispose());
    const note = runtime.openDocument.noteRef('note2');
    const listener = vi.fn();
    note.subscribe(listener);

    expect(note.getText()).toBe('edited before join');
    expect(peer.openDocument.noteRef('note2').getText()).toBe('edited before join');
    const options = { query: 'updated', limit: 10, childPreviewLimit: 2 };
    expect(await runtime.openDocument.search(options)).toEqual({ flatResults: [], hasMore: false });

    await peer.updateNoteText('note2', 'updated by peer');

    await waitFor(() => {
      expect(note.getText()).toBe('updated by peer');
      expect(listener).toHaveBeenCalledOnce();
    });
    const { flatResults } = await runtime.openDocument.search(options);
    expect(flatResults.map(({ note }) => ({ id: note.id, text: note.text })))
      .toEqual([{ id: 'note2', text: 'updated by peer' }]);
  });

  it('observes addressed state changed through a peer session', meta({
    collabDocId: 'sdkRemoteActions',
    fixture: 'tree',
  }), async ({ remdo }) => {
    await remdo.waitForSynced();
    const peer = await createCollabPeer(remdo);
    await peer.waitForSynced();
    const note = remdo.openDocument.noteRef('note2');
    const listener = vi.fn();
    onTestFinished(note.subscribe(listener));
    const remote = peer.openDocument.noteRef('note2');

    await remote.setChildListType('number');
    await remote.toggleFold();
    await waitFor(() => expect(note.getChildListType()).toBe('number'));
    await remote.toggleChecked();

    await waitFor(() => {
      expect(note.getChecked()).toBe(true);
      expect(note.getFolded()).toBe(true);
      expect(remdo.openDocument.noteRef('note3').getChecked()).toBe(true);
      expect(listener).toHaveBeenCalled();
    });
  });
});
