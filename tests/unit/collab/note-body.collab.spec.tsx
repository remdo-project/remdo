import { describe, expect, it } from 'vitest';
import { waitFor } from '@testing-library/react';
import { $createListItemNode } from '@lexical/list';
import { $createTextNode, UNDO_COMMAND } from 'lexical';
import { $setNoteMarker } from '#client/editor/outline/note-state';

import { $getNoteByText, placeCaretAtNote, pressKey, readOutline, selectStructuralNotes, typeText, meta } from '#tests';
import { createCollabPeer } from './_support/remdo-peers';
import { COLLAB_LONG_TIMEOUT_MS } from './_support/timeouts';

describe('note body collaboration', { timeout: COLLAB_LONG_TIMEOUT_MS }, () => {
  it('a body added on one peer syncs to the other as note body content', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const secondary = await createCollabPeer(remdo);
    expect(readOutline(secondary)).toEqual(readOutline(remdo));

    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'shared body');

    await waitFor(() => {
      expect(secondary).toMatchOutline(`
        - note1
            > shared body
        - note2
        - note3
      `);
    });
  });

  it('delete-wins when one peer removes a body while the other edits it', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const secondary = await createCollabPeer(remdo);

    // Both peers see note1's body.
    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'shared');
    await remdo.waitForSynced();
    await waitFor(() => {
      expect(secondary).toMatchOutline(`
        - note1
            > shared
        - note2
        - note3
      `);
    });

    // Secondary edits inside the body; primary removes the body. Deleting the
    // body wins over the concurrent edit into it (standard Yjs
    // delete-parent vs edit-child resolution) — the body is gone on both peers,
    // with no orphaned content and no divergence.
    await placeCaretAtNote(secondary, 'note1', 0);
    await pressKey(secondary, { key: 'Enter', shift: true });
    await typeText(secondary, 'more');

    await placeCaretAtNote(remdo, 'note1', 0);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await pressKey(remdo, { key: 'a', ctrlOrMeta: true });
    await pressKey(remdo, { key: 'Delete' });

    const expected = `
      - note1
      - note2
      - note3
    `;
    await waitFor(() => {
      expect(remdo).toMatchOutline(expected);
      expect(secondary).toMatchOutline(expected);
    });
    expect(readOutline(secondary)).toEqual(readOutline(remdo));
  });

  it('undo restores both notes and bodies after a two-body merge', meta({ fixture: 'flat' }), async ({ remdo }) => {
    // Merging two bodied notes joins their bodies rather than doing nothing
    // (docs/specs/outliner/body.md "Note merge"). Undo is what makes that safe,
    // so it must reverse the join under collaboration too, where history is
    // backed by the Yjs UndoManager rather than Lexical's own stack.
    const secondary = await createCollabPeer(remdo);

    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'note1 body');
    await placeCaretAtNote(remdo, 'note2', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter', shift: true });
    await typeText(remdo, 'note2 body');
    await remdo.waitForSynced();

    // Separate building the bodies from the merge past the collab undo capture
    // window, so undo reverses the merge rather than coalescing it with the
    // edits that created the bodies.
    await new Promise((resolve) => setTimeout(resolve, 600));

    await placeCaretAtNote(remdo, 'note2', 0);
    await pressKey(remdo, { key: 'Backspace' });
    await remdo.waitForSynced();

    const merged = `
      - note1 note2
          > note1 body
          >
          > note2 body
          - id:: note1
      - note3
    `;
    await waitFor(() => {
      expect(remdo).toMatchOutline(merged);
      expect(secondary).toMatchOutline(merged);
    });

    await remdo.dispatchCommand(UNDO_COMMAND);
    await remdo.waitForSynced();

    const restored = `
      - note1
          > note1 body
      - note2
          > note2 body
      - note3
    `;
    await waitFor(() => {
      expect(remdo).toMatchOutline(restored);
      expect(secondary).toMatchOutline(restored);
    });
    expect(readOutline(secondary)).toEqual(readOutline(remdo));
  });

  it('two bodies joined on one peer reach the other as one body, their text once', meta({ fixture: 'body-and-children' }), async ({ remdo }) => {
    const secondary = await createCollabPeer(remdo);
    await remdo.mutate(() => {
      const body = $createListItemNode();
      $setNoteMarker(body, 'block');
      $getNoteByText('note2').insertAfter(body.append($createTextNode('more')));
    });
    await remdo.waitForSynced();

    await selectStructuralNotes(remdo, 'note2');
    await pressKey(remdo, { key: 'Delete' });
    await remdo.waitForSynced();

    const joined = `
      - note1
          > body
          >
          > more
    `;
    await waitFor(() => {
      expect(remdo).toMatchOutline(joined);
      expect(secondary).toMatchOutline(joined);
    });
    expect(readOutline(secondary)).toEqual(readOutline(remdo));
  });
});
