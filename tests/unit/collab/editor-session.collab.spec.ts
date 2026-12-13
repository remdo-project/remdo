import { waitFor } from '@testing-library/react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { meta, placeCaretAtNote } from '#tests';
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
      const { children } = await remdo.note('note3').read();
      expect(children).toMatchObject([{ text: 'note2', marker: { checkbox: true } }, { text: 'note4', marker: { checkbox: true } }]);
      expect(listener).toHaveBeenCalled();
    });
    expect((await remdo.note('note1').read()).children).toEqual([]);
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
    const note = runtime.editorSession.note('note2');
    const listener = vi.fn();
    runtime.editorSession.subscribe(listener);

    expect((await note.read()).text).toBe('edited before join');
    expect((await peer.note('note2').read()).text).toBe('edited before join');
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

    await peer.note('note2').setListType('number');
    await peer.note('note2').setFolded(true);
    await peer.note('note2').setChecked(true);

    await waitFor(async () => {
      await expect(remdo.note('note2').read()).resolves.toMatchObject({
        checked: true,
        folded: true,
        children: [{ marker: { kind: 'number' }, checked: true }],
      });
    });
  });
});
