import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { NoteUnavailableError } from '#note-sdk';
import { meta } from '#tests';
import { $requireRootContentList } from '#client/editor/outline/schema';
import { getContentSiblings } from '#client/editor/outline/list-structure';
import { markerState } from '#client/editor/outline/note-state';
import { $setState } from 'lexical';
import { createLexicalEditorSessionRuntime } from './lexical-editor-session';

describe('document note in an opened editor', () => {
  it('exposes real parents between editor notes and the document content', meta({ fixture: 'tree-list-types' }), ({ remdo }) => {
    const docId = remdo.getCollabDocId();
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId });
    onTestFinished(runtime.dispose);
    runtime.start();
    runtime.setSourceReady(true);
    const { root, noteRef } = runtime.editorSession;
    const parent = noteRef('note2').getParent();
    expect(parent.getKind()).toBe('editor-note');
    expect(parent.as('editor-note').getText()).toBe('note1');
    expect(parent.getParent()).toBe(root.content);
    expect(root.getId()).toBe(docId);
    expect(root.content.getById('note1')!.getParent()).toBe(root.content);
    expect(root.content.getById('note2')).toBeNull();
    expect(() => root.as('editor-note')).toThrow('expected "editor-note"');
  });

  it('observes root children and independent readiness without loading missing data', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
    onTestFinished(runtime.dispose);
    const root = runtime.editorSession.root;
    const changed = vi.fn();
    onTestFinished(root.subscribe(changed));
    runtime.start();
    expect(changed).toHaveBeenCalledOnce();
    expect(root.content.getChildren).toThrow(NoteUnavailableError);
    changed.mockClear();

    runtime.setSourceReady(true);
    await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
    changed.mockClear();
    await root.content.appendChildren([{ text: 'Added' }]);
    await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
    expect(root.content.getChildren().at(-1)!.getText()).toBe('Added');
    changed.mockClear();
    await remdo.mutate(() => {
      for (const item of getContentSiblings($requireRootContentList())) $setState(item, markerState, 'number');
    });
    await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
    expect(root.content.getChildListType()).toBe('number');
    changed.mockClear();

    runtime.setSourceReady(false);
    expect(changed).toHaveBeenCalledOnce();
    expect(root.content.getChildren).toThrow(NoteUnavailableError);
    changed.mockClear();
    runtime.setSourceReady(true);
    await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
  });

  it('lets root subscribers perform another content operation after a child-list change', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
    onTestFinished(runtime.dispose);
    runtime.start();
    runtime.setSourceReady(true);
    const root = runtime.editorSession.root;
    let appended = false;
    let followup: Promise<string[]> | undefined;
    onTestFinished(root.subscribe(() => {
      if (!appended && root.content.getChildren().at(-1)?.getText() === 'First') {
        appended = true;
        followup = root.content.appendChildren([{ text: 'From subscriber' }]);
      }
    }));
    await root.content.appendChildren([{ text: 'First' }]);
    await vi.waitFor(() => expect(followup).toBeDefined());
    await followup;
    expect(root.content.getChildren().slice(-2).map((note) => note.getText())).toEqual(['First', 'From subscriber']);
  });

  it('expires one opened reference permanently while other references to the document remain usable', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const open = () => {
      const runtime = createLexicalEditorSessionRuntime({ editor: remdo.editor, docId: remdo.getCollabDocId() });
      onTestFinished(runtime.dispose);
      runtime.start();
      runtime.setSourceReady(true);
      return runtime;
    };
    const first = open();
    const second = open();
    const oldRoot = first.editorSession.root;
    const changed = vi.fn();
    const stop = oldRoot.subscribe(changed);
    first.dispose();
    expect(changed).toHaveBeenCalledOnce();
    expect(oldRoot.getId()).toBe(remdo.getCollabDocId());
    expect(oldRoot.getChildren).toThrow(NoteUnavailableError);
    expect(oldRoot.content.getChildren).toThrow(NoteUnavailableError);
    await expect(oldRoot.content.appendChildren([{ text: 'Must not write' }])).rejects.toThrow(NoteUnavailableError);
    expect(second.editorSession.root.content.getChildren()[0]!.getText()).toBe('note1');

    const reopened = open().editorSession.root;
    expect(reopened.getId()).toBe(oldRoot.getId());
    expect(reopened).not.toBe(oldRoot);
    expect(reopened.content.getChildren()[0]!.getText()).toBe('note1');
    expect(oldRoot.content.getChildren).toThrow(NoteUnavailableError);
    stop();
    stop();
  });

  it('gives content-only hosts a document identity without inventing metadata', meta({ fixture: 'flat' }), ({ remdo }) => {
    const root = remdo.editorSession.root;
    expect(root.getId()).toBe(remdo.getCollabDocId());
    expect(root.getKind()).toBe('document');
    expect(root.getParent).toThrow(NoteUnavailableError);
    expect(root.content.getChildren()[0]!.getParent()).toBe(root.content);
    expect(root.getText).toThrow(NoteUnavailableError);
    expect(root.canRename()).toBe(false);
    expect(root.canDelete()).toBe(false);
  });
});
