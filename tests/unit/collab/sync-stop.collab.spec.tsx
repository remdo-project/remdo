import assert from 'node:assert';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { render, screen } from '@testing-library/react';
import { $getRoot } from 'lexical';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { meta, TestMantineProvider } from '#tests';
import { asCollaborationProviderEvents, createProviderFactory, waitForSync } from '#collaboration/runtime';
import { resolveCollabServerOrigin } from '#platform/net/origins';
import { notebookRoom } from '#platform/net/notebook-room';
import { createNotebook } from './_support/notebooks';
import { renderRemdoEditor } from './_support/render-editor';
import { TestEditorView } from './_support/test-editor-view';
import { COLLAB_LONG_TIMEOUT_MS } from './_support/timeouts';

const items = (doc: Y.Doc) => (doc.get('root-v2', Y.XmlElement).toArray()[0] as Y.XmlElement).toArray() as Y.XmlElement[];
const texts = (doc: Y.Doc) => items(doc).map((item) => (item.toArray()[0] as Y.XmlText).toString());

describe('collaboration sync failure', { timeout: COLLAB_LONG_TIMEOUT_MS }, () => {
  it(
    'stops a tab that can\'t apply a change to its document, sending nothing it holds from then',
    meta({ expectedConsoleIssues: ['collaboration.sync-stopped'] }),
    async () => {
      const notebook = await createNotebook('- note1\n- note2\n- note3\n');
      const tab = await renderRemdoEditor(notebook);
      const { provider, doc } = createProviderFactory({ visibleOrigin: resolveCollabServerOrigin() })(notebookRoom(notebook), new Map());
      assert(provider instanceof HocuspocusProvider);
      try {
        await provider.connect();
        await waitForSync(asCollaborationProviderEvents(provider));
        expect(texts(doc)).toEqual(['note1', 'note2', 'note3']);

        // As a client of a release that adds a node type sends one.
        items(doc)[0]!.insert(1, [new Y.XmlElement('unknown')]);
        await screen.findByText('Can\'t show this document');

        tab.api.editor.update(() => $getRoot().clear(), { discrete: true });
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(texts(doc)).toEqual(['note1', 'note2', 'note3']);
      } finally {
        tab.unmount();
        provider.destroy();
        doc.destroy();
      }
    },
  );

  it(
    'stops a tab opening a document it can\'t apply, leaving the document whole',
    meta({ expectedConsoleIssues: ['collaboration.sync-stopped'] }),
    async () => {
      const notebook = await createNotebook('- note1\n- note2\n- note3\n');
      const { provider, doc } = createProviderFactory({ visibleOrigin: resolveCollabServerOrigin() })(notebookRoom(notebook), new Map());
      assert(provider instanceof HocuspocusProvider);
      let unmount = () => {};
      try {
        await provider.connect();
        await waitForSync(asCollaborationProviderEvents(provider));
        items(doc)[0]!.insert(1, [new Y.XmlElement('unknown')]);

        // The tab never shows the document, so its test bridge, which waits for that, never comes.
        ({ unmount } = render(
          <TestMantineProvider>
            <TestEditorView docId={notebook} room={notebookRoom(notebook)} />
          </TestMantineProvider>,
        ));
        await screen.findByText('Can\'t show this document');
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(texts(doc)).toEqual(['note1', 'note2', 'note3']);
      } finally {
        unmount();
        provider.destroy();
        doc.destroy();
      }
    },
  );
});
