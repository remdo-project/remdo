import { $getNoteByText, getNoteElement, getNoteKey, meta, placeCaretAtNote, pressKey, readCaretNoteId, selectNoteRange } from '#tests';
import { act, waitFor } from '@testing-library/react';
import { describe, expect, it, onTestFinished } from 'vitest';

import { FOLD_VIEW_TO_LEVEL_COMMAND, SET_NOTE_FOLD_COMMAND } from '#client/editor/foundation/commands';
import { removeNoteSubtree } from '#client/editor/outline/selection/tree';

describe('folding (docs/specs/outliner/folding.md)', () => {
  it('stores folded only when true', meta({ fixture: 'basic' }), async ({ remdo }) => {
    const noteKey = getNoteKey(remdo, 'note1');
    await remdo.dispatchCommand(SET_NOTE_FOLD_COMMAND, { state: 'toggle', noteItemKey: noteKey });

    expect(remdo).toMatchOutline(`
      - note1
          - folded:: true
          - note2
      - note3
    `);

    await remdo.dispatchCommand(SET_NOTE_FOLD_COMMAND, { state: 'toggle', noteItemKey: noteKey });

    expect(remdo).toMatchOutline(`
      - note1
          - note2
      - note3
    `);
  });

  it('clears folded when the last child is removed', meta({ fixture: 'basic' }), async ({ remdo }) => {
    const noteKey = getNoteKey(remdo, 'note1');
    await remdo.dispatchCommand(SET_NOTE_FOLD_COMMAND, { state: 'toggle', noteItemKey: noteKey });

    await remdo.mutate(() => {
      const child = $getNoteByText('note2');
      removeNoteSubtree(child);
    });

    expect(remdo).toMatchOutline(`
      - note1
      - note3
    `);
  });

  it('does not fold leaf notes', meta({ fixture: 'basic' }), async ({ remdo }) => {
    const noteKey = getNoteKey(remdo, 'note3');
    await remdo.dispatchCommand(SET_NOTE_FOLD_COMMAND, { state: 'folded', noteItemKey: noteKey }, { expect: 'noop' });

    expect(remdo).toMatchOutline(`
      - note1
          - note2
      - note3
    `);
  });

  it('row toggle returns focus to the editor when focus was outside it', meta({ fixture: 'basic' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1');

    const outside = document.createElement('input');
    document.body.append(outside);
    outside.focus();
    expect(document.activeElement).toBe(outside);

    const toggle = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('.note-controls__button--expanded');
      if (!el) {
        throw new Error('fold toggle not rendered');
      }
      return el;
    });

    await act(async () => {
      toggle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    });

    expect(document.activeElement).toBe(remdo.editor.getRootElement());
    outside.remove();
  });

  it('hides the row fold toggle while the editor is read-only and restores it when editable', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
    await placeCaretAtNote(remdo, 'note1');
    await waitFor(() => {
      expect(document.querySelector('.note-controls__button--expanded')).not.toBeNull();
    });

    remdo.editor.setEditable(false);
    onTestFinished(() => remdo.editor.setEditable(true));
    await waitFor(() => {
      expect(document.querySelector('.note-controls__button--expanded')).toBeNull();
    });
    expect(document.querySelector('.note-controls__button--menu')).not.toBeNull();

    remdo.editor.setEditable(true);
    await waitFor(() => {
      expect(document.querySelector('.note-controls__button--expanded')).not.toBeNull();
    });
  });

  it('hides the row fold toggle on the zoom root', meta({ fixture: 'tree-complex', viewProps: { zoomNoteId: 'note2' } }), async ({ remdo }) => {
    await waitFor(() => {
      expect(getNoteElement(remdo, 'note2')).toHaveAttribute('data-zoom-root', 'true');
    });
    await placeCaretAtNote(remdo, 'note2');
    await waitFor(() => {
      expect(document.querySelector('.note-controls__button--menu')).not.toBeNull();
    });
    expect(document.querySelector('.note-controls__button--expanded')).toBeNull();
    expect(document.querySelector('.note-controls__button--folded')).toBeNull();
  });

  it('keeps the caret when the editor session folds the zoom root or its ancestor', meta({ fixture: 'tree-complex', viewProps: { zoomNoteId: 'note2' } }), async ({ remdo }) => {
    await waitFor(() => {
      expect(getNoteElement(remdo, 'note2')).toHaveAttribute('data-zoom-root', 'true');
    });
    await placeCaretAtNote(remdo, 'note3');

    await remdo.editorSession.noteRef('note2').toggleFold();
    await remdo.editorSession.noteRef('note1').toggleFold();

    expect(remdo.editorSession.noteRef('note2').getFolded()).toBe(true);
    expect(remdo.editorSession.noteRef('note1').getFolded()).toBe(true);
    expect(remdo).toMatchSelection({ state: 'caret', note: 'note3' });
  });

  it('auto-expands a folded parent when indenting a new child', meta({ fixture: 'basic' }), async ({ remdo }) => {
    const noteKey = getNoteKey(remdo, 'note1');
    await remdo.dispatchCommand(SET_NOTE_FOLD_COMMAND, { state: 'toggle', noteItemKey: noteKey });

    await placeCaretAtNote(remdo, 'note3', 0);
    await pressKey(remdo, { key: 'Tab' });

    expect(remdo).toMatchOutline(`
      - note1
          - note2
          - note3
    `);
  });

  it('sets explicit folded and unfolded states', meta({ fixture: 'basic' }), async ({ remdo }) => {
    const noteKey = getNoteKey(remdo, 'note1');
    await remdo.dispatchCommand(SET_NOTE_FOLD_COMMAND, { state: 'folded', noteItemKey: noteKey });

    expect(remdo).toMatchOutline(`
      - note1
          - folded:: true
          - note2
      - note3
    `);

    await remdo.dispatchCommand(SET_NOTE_FOLD_COMMAND, { state: 'unfolded', noteItemKey: noteKey });

    expect(remdo).toMatchOutline(`
      - note1
          - note2
      - note3
    `);
  });

  it('keeps a selected note range that includes the folded note', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
    await selectNoteRange(remdo, 'note2', 'note4');
    await remdo.dispatchCommand(SET_NOTE_FOLD_COMMAND, { state: 'folded', noteItemKey: getNoteKey(remdo, 'note2') });

    expect(remdo).toMatchSelection({ state: 'structural', notes: ['note2', 'note3', 'note4'] });
  });

  it('collapses a selected note range that the folded note hides', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
    await selectNoteRange(remdo, 'note2', 'note4');
    await remdo.dispatchCommand(SET_NOTE_FOLD_COMMAND, { state: 'folded', noteItemKey: getNoteKey(remdo, 'note1') });

    expect(remdo).toMatchSelection({ state: 'caret', note: 'note1' });
  });

  it('folds the document view to a specific level and clears it with 0', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
    await remdo.dispatchCommand(FOLD_VIEW_TO_LEVEL_COMMAND, { level: 1 });

    expect(remdo).toMatchOutline(`
      - note1
          - folded:: true
          - note2
              - note3
          - note4
      - note5
      - note6
          - folded:: true
          - note7
    `);

    await remdo.dispatchCommand(FOLD_VIEW_TO_LEVEL_COMMAND, { level: 2 });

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

    await remdo.dispatchCommand(FOLD_VIEW_TO_LEVEL_COMMAND, { level: 0 });

    expect(remdo).toMatchOutline(`
      - note1
          - note2
              - note3
          - note4
      - note5
      - note6
          - note7
    `);
  });

  it(
    'scopes fold view to level to the current zoom boundary only',
    meta({ fixture: 'tree-complex', viewProps: { zoomNoteId: 'note1' } }),
    async ({ remdo }) => {
      const note6Key = getNoteKey(remdo, 'note6');
      await remdo.dispatchCommand(SET_NOTE_FOLD_COMMAND, { state: 'folded', noteItemKey: note6Key });

      await remdo.dispatchCommand(FOLD_VIEW_TO_LEVEL_COMMAND, { level: 1 });

      expect(remdo).toMatchOutline(`
        - note1
            - note2
                - folded:: true
                - note3
            - note4
        - note5
        - note6
            - folded:: true
            - note7
      `);
    }
  );

  it(
    'collapses the caret to the nearest visible ancestor when fold view to level hides the active note',
    meta({ fixture: 'tree-complex', viewProps: { zoomNoteId: 'note1' } }),
    async ({ remdo }) => {
      await placeCaretAtNote(remdo, 'note3', 2);

      await remdo.dispatchCommand(FOLD_VIEW_TO_LEVEL_COMMAND, { level: 1 });

      expect(readCaretNoteId(remdo)).toBe('note2');
    }
  );
});
