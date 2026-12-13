import { $getNoteByText, getNoteElement, getNoteKey, meta, placeCaretAtNote, readFolded, readOutline } from '#tests';
import { fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { NoteRead } from '#note-sdk';

import { $setState } from 'lexical';
import { OPEN_NOTE_MENU_COMMAND } from '#client/editor/foundation/commands';
import { $getOrCreateChildList, getNodesForNote } from '#client/editor/outline/list-structure';
import { markerState } from '#client/editor/outline/note-state';
import { handleNoteMenuShortcut } from '#client/editor/menu/note-menu-shortcuts';
import { $applyTree } from '../../../headless/outline-tree/apply';
import { readDocument } from '../../../headless/text-format/read';

const createShortcutEvent = (key: string) => ({
  key,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  preventDefault: vi.fn(),
  stopPropagation: vi.fn(),
});

describe('quick action menu (docs/specs/outliner/menu.md)', () => {
  it('resolves the focus note when opened without an explicit row', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note2');

    await remdo.dispatchCommand(OPEN_NOTE_MENU_COMMAND, undefined);

    await waitFor(() => {
      expect(document.querySelector('[data-note-menu] [data-note-menu-item="zoom"]')).not.toBeNull();
    });
  });

  it('shows note, children, and view sections', meta({ fixture: 'tree-list-types' }), async ({ remdo }) => {
    const noteKey = getNoteKey(remdo, 'note1');
    await remdo.dispatchCommand(OPEN_NOTE_MENU_COMMAND, { noteItemKey: noteKey });

    await waitFor(() => {
      expect(document.querySelector('[data-note-menu] [data-note-menu-item="zoom"]')).not.toBeNull();
    });

    expect(document.querySelector('[data-note-menu-section="note"]')?.textContent).toBe('Note');
    expect(document.querySelector('[data-note-menu-section="children"]')?.textContent).toBe('Children');
    expect(document.querySelector('[data-note-menu-section="view"]')?.textContent).toBe('View');
    expect(document.querySelector('[data-note-menu-item="toggle-checked"]')).not.toBeNull();
    expect(document.querySelector('[data-note-menu-item="zoom"]')).not.toBeNull();
    expect(document.querySelector('[data-note-menu-item="list-check"]')).not.toBeNull();
    expect(document.querySelector('[data-note-menu-item="list-bullet"]')).not.toBeNull();
    expect(document.querySelector('[data-note-menu-item="view-fold-to-level"]')).not.toBeNull();
  });

  it('offers only zooming in a read-only editor', meta({ fixture: 'tree-list-types' }), async ({ remdo }) => {
    remdo.editor.setEditable(false);
    onTestFinished(() => remdo.editor.setEditable(true));
    await remdo.dispatchCommand(OPEN_NOTE_MENU_COMMAND, { noteItemKey: getNoteKey(remdo, 'note1') });
    await waitFor(() => expect(document.querySelector('[data-note-menu] [data-note-menu-item="zoom"]')).not.toBeNull());

    expect([...document.querySelectorAll('[data-note-menu-item]')].map((item) => item.getAttribute('data-note-menu-item')))
      .toEqual(['zoom', 'zoom-out']);
    const before = JSON.stringify(remdo.editor.getEditorState().toJSON());
    fireEvent.keyDown(document.querySelector('[data-note-menu]')!, { key: '1' });
    fireEvent.keyDown(document.querySelector('[data-note-menu]')!, { key: 'f' });
    expect(JSON.stringify(remdo.editor.getEditorState().toJSON())).toBe(before);
  });

  it('shows no list type the text format can\'t hold', meta({ document: '- p\n    - h\n        - g' }), async ({ remdo }) => {
    // Headings under h would be under a list item once h became one.
    await remdo.mutate(() => {
      $setState($getNoteByText('p'), markerState, 'heading:1');
      $setState($getNoteByText('h'), markerState, 'heading:2');
      $setState($getNoteByText('g'), markerState, 'heading:3');
    });
    await remdo.dispatchCommand(OPEN_NOTE_MENU_COMMAND, { noteItemKey: getNoteKey(remdo, 'p') });

    await waitFor(() => expect(document.querySelector('[data-note-menu] [data-note-menu-item="zoom"]')).not.toBeNull());
    expect(document.querySelector('[data-note-menu-section="children"]')).toBeNull();
  });

  // f and g are list items under h, so g would be 200 deep once h became one too.
  const deep = Array.from({ length: 200 }, (_, depth) => `${'    '.repeat(Math.min(depth, 198))}- ${depth < 197 ? `n${depth}` : ['h', 'f', 'g'][depth - 197]}`).join('\n');
  it('shows no list type nesting a note past the text format\'s depth', meta({ document: '- n' }), async ({ remdo }) => {
    // Test documents read only a few levels deep.
    await remdo.mutate(() => $applyTree(readDocument(deep)));
    await remdo.mutate(() => {
      $getOrCreateChildList($getNoteByText('f')).append(...getNodesForNote($getNoteByText('g')));
      $setState($getNoteByText('h'), markerState, 'heading:1');
    });
    await remdo.dispatchCommand(OPEN_NOTE_MENU_COMMAND, { noteItemKey: getNoteKey(remdo, 'n196') });

    await waitFor(() => expect(document.querySelector('[data-note-menu] [data-note-menu-item="zoom"]')).not.toBeNull());
    expect(document.querySelector('[data-note-menu-section="children"]')).toBeNull();
  });

  it('refreshes the open menu when the addressed note changes', meta({ fixture: 'tree-list-types' }), async ({ remdo }) => {
    await remdo.dispatchCommand(OPEN_NOTE_MENU_COMMAND, { noteItemKey: getNoteKey(remdo, 'note1') });
    await waitFor(() => expect(document.querySelector('[data-note-menu-note-id="note1"] [data-note-menu-item="zoom"]')).not.toBeNull());

    await remdo.note('note1').setListType('check');
    await remdo.note('note1').setFolded(true);

    await waitFor(() => {
      expect(document.querySelector('[data-note-menu-item="list-check"]')).toBeNull();
      expect(document.querySelector('[data-note-menu-item="list-bullet"]')).not.toBeNull();
      expect(document.querySelector('[data-note-menu-item="fold"]')?.textContent).toBe('Unfold');
    });
  });

  it('executes against the same note after editor keys are replaced while open', meta({ fixture: 'tree' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1');
    const oldKey = getNoteKey(remdo, 'note2');
    await remdo.dispatchCommand(OPEN_NOTE_MENU_COMMAND, { noteItemKey: oldKey });
    await waitFor(() => expect(document.querySelector('[data-note-menu] [data-note-menu-item="zoom"]')).not.toBeNull());
    remdo.editor.setEditorState(remdo.editor.parseEditorState(JSON.stringify(remdo.getEditorState())));
    expect(getNoteKey(remdo, 'note2')).not.toBe(oldKey);

    fireEvent.click(document.querySelector('[data-note-menu-item="fold"]')!);

    await waitFor(() => expect(document.querySelector('[data-note-menu]')).toBeNull());
    await vi.waitFor(async () => expect(await readFolded(remdo, 'note2')).toBe(true));
    expect(await readFolded(remdo, 'note1')).toBe(false);
  });

  it('ignores its shortcuts until it shows', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const { editorSession } = remdo;
    const note = editorSession.note.bind(editorSession);
    // A read that never settles holds the menu before it shows.
    const read = vi.fn(() => new Promise<never>(() => {}));
    vi.spyOn(editorSession, 'note').mockImplementation((noteId) => ({ ...note(noteId), read }));
    await placeCaretAtNote(remdo, 'note2');

    await remdo.dispatchCommand(OPEN_NOTE_MENU_COMMAND, undefined);
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    // A shortcut key it held back must not type into the note either.
    expect(fireEvent.keyDown(remdo.editor.getRootElement()!, { key: 'z' })).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(getNoteElement(remdo, 'note2')).not.toHaveAttribute('data-zoom-root');
  });

  it('shows the latest check when an earlier one finishes after it', meta({ fixture: 'tree' }), async ({ remdo }) => {
    const { editorSession } = remdo;
    const note = editorSession.note.bind(editorSession);
    const pending: Array<(folded: boolean) => void> = [];
    const read = vi.fn((noteId: string) => new Promise<NoteRead>((resolve) => {
      pending.push((folded) => void note(noteId).read({ depth: 1 }).then((real) => resolve(real.kind === 'outlineNote' ? { ...real, folded } : real)));
    }));
    vi.spyOn(editorSession, 'note').mockImplementation((noteId) => ({ ...note(noteId), read: () => read(noteId) }));
    await placeCaretAtNote(remdo, 'note2');
    await remdo.dispatchCommand(OPEN_NOTE_MENU_COMMAND, undefined);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));

    // Under collaboration an edit may notify more than once, each notice starting a check.
    await remdo.mutate(() => $getNoteByText('note1').remove());
    await vi.waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const [latest, ...earlier] = pending.toReversed();
    latest!(true);
    await waitFor(() => expect(document.querySelector('[data-note-menu-item="fold"]')).toHaveTextContent('Unfold'));
    for (const resolve of earlier) resolve(false);
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(document.querySelector('[data-note-menu-item="fold"]')).toHaveTextContent('Unfold');
  });

  it('closes when its addressed note disappears', meta({ fixture: 'flat' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1');
    await remdo.dispatchCommand(OPEN_NOTE_MENU_COMMAND, { noteItemKey: getNoteKey(remdo, 'note3') });
    await waitFor(() => expect(document.querySelector('[data-note-menu] [data-note-menu-item="zoom"]')).not.toBeNull());

    await remdo.mutate(() => $getNoteByText('note3').remove());

    await waitFor(() => expect(document.querySelector('[data-note-menu]')).toBeNull());
  });

  it('stays open when the window scrolls', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const noteKey = getNoteKey(remdo, 'note1');
    await remdo.dispatchCommand(OPEN_NOTE_MENU_COMMAND, { noteItemKey: noteKey });
    await waitFor(() => {
      expect(document.querySelector('[data-note-menu] [data-note-menu-item="zoom"]')).not.toBeNull();
    });

    fireEvent.scroll(window);

    expect(document.querySelector('[data-note-menu]')).not.toBeNull();
  });

  it('does not move focus into the editor on outside pointer dismiss', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const noteKey = getNoteKey(remdo, 'note1');
    await remdo.dispatchCommand(OPEN_NOTE_MENU_COMMAND, { noteItemKey: noteKey });
    await waitFor(() => {
      expect(document.querySelector('[data-note-menu]')?.contains(document.activeElement)).toBe(true);
    });

    const editorRoot = remdo.editor.getRootElement();
    expect(editorRoot).not.toBeNull();
    const outside = document.createElement('button');
    document.body.append(outside);
    fireEvent.pointerDown(outside);

    await waitFor(() => {
      expect(document.querySelector('[data-note-menu]')).toBeNull();
    });
    expect(document.activeElement).not.toBe(editorRoot);
    outside.remove();
  });

  it('routes digit shortcuts to fold view levels', () => {
    const event = createShortcutEvent('1');
    const foldViewToLevel = vi.fn();
    const actions = {
      foldViewToLevel,
      toggleFold: vi.fn(),
      zoom: vi.fn(),
    };

    expect(handleNoteMenuShortcut(event, actions)).toBe(true);

    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(event.stopPropagation).toHaveBeenCalledTimes(1);
    expect(foldViewToLevel).toHaveBeenCalledWith(1);
    expect(actions.toggleFold).not.toHaveBeenCalled();
    expect(actions.zoom).not.toHaveBeenCalled();
  });

  it('routes F only when the fold action is available', () => {
    const event = createShortcutEvent('f');
    const toggleFold = vi.fn();
    const actions = {
      foldViewToLevel: vi.fn(),
      toggleFold,
      zoom: vi.fn(),
    };

    expect(handleNoteMenuShortcut(event, actions)).toBe(true);
    expect(toggleFold).toHaveBeenCalledTimes(1);

    toggleFold.mockClear();
    expect(handleNoteMenuShortcut(createShortcutEvent('f'), {
      ...actions,
      toggleFold: undefined,
    })).toBe(false);
    expect(toggleFold).not.toHaveBeenCalled();
  });

  it('hides Fold for the zoom root but not for its descendants', meta({ fixture: 'tree-complex', viewProps: { zoomNoteId: 'note1' } }), async ({ remdo }) => {
    await remdo.dispatchCommand(OPEN_NOTE_MENU_COMMAND, { noteItemKey: getNoteKey(remdo, 'note1') });
    await waitFor(() => expect(document.querySelector('[data-note-menu-note-id="note1"] [data-note-menu-item="zoom"]')).not.toBeNull());
    expect(document.querySelector('[data-note-menu-item="fold"]')).toBeNull();
    fireEvent.keyDown(document.querySelector('[data-note-menu]')!, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector('[data-note-menu]')).toBeNull());

    await remdo.dispatchCommand(OPEN_NOTE_MENU_COMMAND, { noteItemKey: getNoteKey(remdo, 'note2') });
    await waitFor(() => expect(document.querySelector('[data-note-menu-note-id="note2"] [data-note-menu-item="zoom"]')).not.toBeNull());
    expect(document.querySelector('[data-note-menu-item="fold"]')).not.toBeNull();
  });

  it('hides Fold for a note whose only child is a body', meta({ document: '- a\n    > body\n- b\n    - c' }), async ({ remdo }) => {
    await remdo.dispatchCommand(OPEN_NOTE_MENU_COMMAND, { noteItemKey: getNoteKey(remdo, 'a') });
    await waitFor(() => expect(document.querySelector('[data-note-menu-note-id="a"] [data-note-menu-item="zoom"]')).not.toBeNull());
    expect(document.querySelector('[data-note-menu-item="fold"]')).toBeNull();
    fireEvent.keyDown(document.querySelector('[data-note-menu]')!, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector('[data-note-menu]')).toBeNull());

    await remdo.dispatchCommand(OPEN_NOTE_MENU_COMMAND, { noteItemKey: getNoteKey(remdo, 'b') });
    await waitFor(() => expect(document.querySelector('[data-note-menu-note-id="b"] [data-note-menu-item="zoom"]')).not.toBeNull());
    expect(document.querySelector('[data-note-menu-item="fold"]')).not.toBeNull();
  });

  it('closes without failing when its note loses the action before the menu refreshes', meta({ fixture: 'tree' }), async ({ remdo }) => {
    await remdo.dispatchCommand(OPEN_NOTE_MENU_COMMAND, { noteItemKey: getNoteKey(remdo, 'note2') });
    const convert = await waitFor(() => {
      const element = document.querySelector('[data-note-menu-item="list-number"]');
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });

    remdo.editor.update(() => $getNoteByText('note3').remove(), { discrete: true });
    const before = readOutline(remdo);
    fireEvent.click(convert);

    await waitFor(() => expect(document.querySelector('[data-note-menu]')).toBeNull());
    expect(readOutline(remdo)).toEqual(before);
  });

  it(
    'applies level 1 when fold to level is clicked',
    meta({ fixture: 'tree-complex', viewProps: { zoomNoteId: 'note1' } }),
    async ({ remdo }) => {
      await waitFor(() => {
        expect(getNoteElement(remdo, 'note1')).toHaveAttribute('data-zoom-root', 'true');
      });
      await placeCaretAtNote(remdo, 'note4');

      const note4Key = getNoteKey(remdo, 'note4');
      await remdo.dispatchCommand(OPEN_NOTE_MENU_COMMAND, { noteItemKey: note4Key });

      const item = await waitFor(() => {
        const element = document.querySelector('[data-note-menu-item="view-fold-to-level"]');
        expect(element).not.toBeNull();
        return element as HTMLElement;
      });

      fireEvent.click(item);

      await waitFor(() => {
        expect(document.querySelector('[data-note-menu]')).toBeNull();
      });

      await waitFor(() => {
        expect(remdo).toMatchOutline(`
          - note1
              - note2
                  - folded:: true
                  - note3
              - note4
          - note5
          - note6
              - note7
        `);
      });
    }
  );
});
