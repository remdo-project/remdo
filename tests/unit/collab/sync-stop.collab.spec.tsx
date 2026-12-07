import { render, screen } from '@testing-library/react';
import { $getRoot, TextNode, UNDO_COMMAND } from 'lexical';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { meta, TestMantineProvider } from '#tests';
import { notebookRoom } from '#platform/net/notebook-room';
import { createNotebook, openNotebookRoom } from './_support/notebooks';
import { renderRemdoEditor } from './_support/render-editor';
import { TestEditorView } from './_support/test-editor-view';
import { COLLAB_LONG_TIMEOUT_MS } from './_support/timeouts';

const items = (doc: Y.Doc) => (doc.get('root-v2', Y.XmlElement).toArray()[0] as Y.XmlElement).toArray() as Y.XmlElement[];
const texts = (doc: Y.Doc) => items(doc).map((item) => (item.toArray()[0] as Y.XmlText).toString());
type Awareness = Awaited<ReturnType<typeof openNotebookRoom>>['awareness'];

const otherClients = (awareness: Awareness) => [...awareness.getStates().keys()].filter((id) => id !== awareness.clientID);

// The hub handles a client's messages in order and drops its awareness when its connection closes, so
// once the tab's awareness is gone the room holds everything the tab sent.
async function tabDisconnected(awareness: Awareness) {
  await expect.poll(() => otherClients(awareness)).toEqual([]);
}

describe('collaboration sync failure', { timeout: COLLAB_LONG_TIMEOUT_MS }, () => {
  it(
    'stops a tab that can\'t apply a change to its document, sending nothing it holds from then',
    meta({ expectedConsoleIssues: ['collaboration.sync-stopped'] }),
    async () => {
      const notebook = await createNotebook('- note1\n- note2\n- note3\n');
      const tab = await renderRemdoEditor(notebook);
      const room = await openNotebookRoom(notebook);
      try {
        await expect.poll(() => otherClients(room.awareness)).not.toEqual([]);
        expect(texts(room.doc)).toEqual(['note1', 'note2', 'note3']);

        // As a client of a release that adds a node type sends one.
        items(room.doc)[0]!.insert(1, [new Y.XmlElement('unknown')]);
        await screen.findByText('Can\'t show this document');

        tab.api.editor.update(() => $getRoot().clear(), { discrete: true });
        await tabDisconnected(room.awareness);
        expect(texts(room.doc)).toEqual(['note1', 'note2', 'note3']);
      } finally {
        tab.unmount();
        room.close();
      }
    },
  );

  it(
    'stops a tab whose undo it can\'t apply, sending nothing it holds from then',
    meta({ expectedConsoleIssues: ['collaboration.sync-stopped'] }),
    async () => {
      const notebook = await createNotebook('- note1\n- note2\n');
      const tab = await renderRemdoEditor(notebook);
      const room = await openNotebookRoom(notebook);
      let failing = false;
      // Any error applying the undo stands in for a change the tab can't read.
      const removeTransform = tab.api.editor.registerNodeTransform(TextNode, () => {
        if (failing) throw new Error('unappliable');
      });
      try {
        await expect.poll(() => otherClients(room.awareness)).not.toEqual([]);
        await tab.api.mutate(() => $getRoot().getAllTextNodes()[0]!.setTextContent('edited'));
        await expect.poll(() => texts(room.doc)).toEqual(['edited', 'note2']);

        failing = true;
        tab.api.editor.dispatchCommand(UNDO_COMMAND, undefined);
        failing = false;
        await screen.findByText('Can\'t show this document');

        tab.api.editor.update(() => $getRoot().clear(), { discrete: true });
        await tabDisconnected(room.awareness);
        expect(texts(room.doc)).toEqual(['note1', 'note2']);
      } finally {
        removeTransform();
        tab.unmount();
        room.close();
      }
    },
  );

  it(
    'stops a tab opening a document it can\'t apply',
    meta({ expectedConsoleIssues: ['collaboration.sync-stopped'] }),
    async () => {
      const notebook = await createNotebook('- note1\n- note2\n- note3\n');
      const room = await openNotebookRoom(notebook);
      let unmount = () => {};
      try {
        items(room.doc)[0]!.insert(1, [new Y.XmlElement('unknown')]);

        // The tab never shows the document, so its test bridge, which waits for that, never comes.
        ({ unmount } = render(
          <TestMantineProvider>
            <TestEditorView docId={notebook} room={notebookRoom(notebook)} />
          </TestMantineProvider>,
        ));
        await screen.findByText('Can\'t show this document');
      } finally {
        unmount();
        room.close();
      }
    },
  );
});
