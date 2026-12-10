import { $getRoot, $isTextNode } from 'lexical';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { NotesRoute } from '#note-sdk';
import { createLexicalEditorSessionRuntime } from '#client/editor/note-sdk-adapters/lexical-editor-session';
import { CollabSession } from '#collaboration/session';
import { renderRemdoEditor } from './_support/render-editor';
import { createNotebook, readme } from './_support/notebooks';
import { COLLAB_LONG_TIMEOUT_MS } from './_support/timeouts';

describe('a notebook document in the editor', { timeout: COLLAB_LONG_TIMEOUT_MS }, () => {
  it('saves what is typed to the notebook\'s file', async () => {
    const notebook = await createNotebook('- Flights\n');
    const { api: remdo, unmount } = await renderRemdoEditor(notebook);
    onTestFinished(unmount);
    await expect.poll(() => remdo.validate(() => $getRoot().getTextContent())).toContain('Flights');

    await remdo.mutate(() => {
      const text = $getRoot().getAllTextNodes().find((node) => node.getTextContent() === 'Flights');
      if ($isTextNode(text)) text.setTextContent('Flights booked');
    });

    await expect.poll(async () => (await readme(notebook)).content, { timeout: 15_000 }).toBe('- Flights booked\n');
  });

  it('saves unsaved edits before the server reads the open notebook', async () => {
    const notebook = await createNotebook('- Flights\n');
    const attach = vi.spyOn(CollabSession.prototype, 'attach');
    const { api: remdo, unmount } = await renderRemdoEditor(notebook);
    onTestFinished(unmount);
    const session = (attach.mock.contexts as CollabSession[]).at(-1)!;
    attach.mockRestore();
    await expect.poll(() => remdo.validate(() => $getRoot().getTextContent())).toContain('Flights');
    const server: NotesRoute = {
      read: async () => readme(notebook),
      call: () => Promise.reject(new Error('This case only reads.')),
    };
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: notebook, server, persist: () => session.persist() });
    runtime.start();
    runtime.setSourceReady(true);
    onTestFinished(runtime.dispose);

    await remdo.mutate(() => {
      const text = $getRoot().getAllTextNodes().find((node) => node.getTextContent() === 'Flights');
      if ($isTextNode(text)) text.setTextContent('Flights booked');
    });
    await remdo.waitForSynced();

    // Content is the saved file's, so the server reads it once the edit is saved.
    const read = await runtime.editorSession.notes.read(`${notebook}/README.md`, { content: true });
    expect(read.content).toBe('- Flights booked\n');
  });
});
