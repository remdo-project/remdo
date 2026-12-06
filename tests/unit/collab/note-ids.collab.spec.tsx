import { $getNoteByText,
  copySelection,
  cutSelection,
  pastePayload,
  placeCaretAtNote,
  pressKey,
  readOutline,
  selectStructuralNotes,
  typeText,
  meta } from '#tests';
import { waitFor } from '@testing-library/react';
import { $createListItemNode } from '@lexical/list';
import { describe, expect, it } from 'vitest';
import { $createTextNode, $setState } from 'lexical';
import { noteIdState } from '#client/editor/runtime/note-ids/note-id-state';
import { brokenEditorStates } from '#tests-common/broken-editor-states';
import { createCollabPeer } from './_support/remdo-peers';
import { COLLAB_LONG_TIMEOUT_MS } from './_support/timeouts';

describe('collaboration note ids', { timeout: COLLAB_LONG_TIMEOUT_MS }, () => {
  it(
    'repairs duplicate note ids when the editor opens a room holding them',
    meta({
      editorState: brokenEditorStates.duplicateNoteId,
      // The seeding editor's schema check reports the duplicate it writes to the room.
      expectedConsoleIssues: [
        'runtime.invariant duplicate-note-id path=1 noteId=duplicated',
        'runtime.invariant note-id-normalized duplicate-note-id path=1',
      ],
    }),
    async ({ remdo }) => {
      const [first, second] = readOutline(remdo);
      expect([first?.text, second?.text]).toEqual(['note1', 'note2']);
      expect(first?.noteId).toBe('duplicated');
      expect(second?.noteId).not.toBe('duplicated');
    }
  );

  it('preserves new note ids across clients', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const secondary = await createCollabPeer(remdo);

    await placeCaretAtNote(remdo, 'note2', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter' });

    await waitFor(() => {
      const outlineA = readOutline(remdo);
      expect(readOutline(secondary)).toEqual(outlineA);
    });

    const outlineA = readOutline(remdo);
    const baseline = new Set(['note1', 'note2', 'note3']);
    const newIds = outlineA
      .map((note) => note.noteId)
      .filter((noteId) => !baseline.has(noteId));

    expect(newIds).toHaveLength(1);
    expect(readOutline(secondary)).toEqual(outlineA);
  });

  it('keeps ids unique after inserts from multiple clients', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const secondary = await createCollabPeer(remdo);

    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await pressKey(remdo, { key: 'Enter' });
    await Promise.all([remdo.waitForSynced(), secondary.waitForSynced()]);

    await placeCaretAtNote(secondary, 'note3', Number.POSITIVE_INFINITY);
    await pressKey(secondary, { key: 'Enter' });

    await waitFor(() => {
      expect(readOutline(secondary)).toEqual(readOutline(remdo));
    });

    const outlineA = readOutline(remdo);
    const noteIds = outlineA.map((note) => note.noteId);
    const uniqueIds = new Set(noteIds);

    expect(uniqueIds.size).toBe(noteIds.length);
    expect(readOutline(secondary)).toEqual(outlineA);
  });

  it('keeps ids unique after concurrent inserts at the same location', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const secondary = await createCollabPeer(remdo);

    await Promise.all([
      (async () => {
        await placeCaretAtNote(remdo, 'note2', Number.POSITIVE_INFINITY);
        await pressKey(remdo, { key: 'Enter' });
      })(),
      (async () => {
        await placeCaretAtNote(secondary, 'note2', Number.POSITIVE_INFINITY);
        await pressKey(secondary, { key: 'Enter' });
      })(),
    ]);

    let outlineA = readOutline(remdo);
    await waitFor(() => {
      outlineA = readOutline(remdo);
      const baseline = new Set(['note1', 'note2', 'note3']);
      const noteIds = outlineA.map((note) => note.noteId);
      const newIds = noteIds.filter((noteId) => !baseline.has(noteId));

      expect(newIds).toHaveLength(2);
      expect(new Set(noteIds).size).toBe(noteIds.length);
    });
    expect(readOutline(secondary)).toEqual(outlineA);
  });

  it('regenerates ids for paste across clients', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const secondary = await createCollabPeer(remdo);

    await selectStructuralNotes(remdo, 'note2');
    const clipboardPayload = await copySelection(remdo);
    await pressKey(remdo, { key: 'Delete' });
    await waitFor(() => {
      expect(readOutline(secondary)).toEqual(readOutline(remdo));
    });

    await placeCaretAtNote(remdo, 'note1', Number.POSITIVE_INFINITY);
    await pastePayload(remdo, clipboardPayload);

    const expected = `
      - note1
          - id:: note1
      - note2
      - note3
          - id:: note3
    `;

    await waitFor(() => {
      expect(remdo).toMatchOutline(expected);
      expect(secondary).toMatchOutline(expected);
    });

    const pastedId = readOutline(remdo).find((note) => note.text === 'note2')?.noteId;
    expect(pastedId).toEqual(expect.any(String));
    expect(pastedId).not.toBe('note2');
  });

  it('regenerates ids when pasting over existing content across clients', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const secondary = await createCollabPeer(remdo);

    await selectStructuralNotes(remdo, 'note2');
    const clipboardPayload = await copySelection(remdo);
    await placeCaretAtNote(remdo, 'note3', Number.POSITIVE_INFINITY);
    await pastePayload(remdo, clipboardPayload);

    await waitFor(() => {
      const outlineA = readOutline(remdo);
      const noteIds = outlineA.map((note) => note.noteId);

      expect(outlineA).toHaveLength(4);
      expect(outlineA[1]?.noteId).toBe('note2');
      expect(noteIds.filter((noteId) => noteId === 'note2')).toHaveLength(1);
      expect(new Set(noteIds).size).toBe(noteIds.length);
      expect(readOutline(secondary)).toEqual(outlineA);
    });
  });

  it('regenerates ids for multi-note structural paste across clients', meta({ fixture: 'tree-complex' }), async ({ remdo }) => {
    const secondary = await createCollabPeer(remdo);

    await selectStructuralNotes(remdo, 'note2', 'note4');
    await waitFor(() => {
      expect(remdo).toMatchSelection({ state: 'structural', notes: ['note2', 'note3', 'note4'] });
    });
    const clipboardPayload = await copySelection(remdo);
    await pressKey(remdo, { key: 'Delete' });
    await waitFor(() => {
      expect(readOutline(secondary)).toEqual(readOutline(remdo));
    });

    await placeCaretAtNote(remdo, 'note5', Number.POSITIVE_INFINITY);
    await pastePayload(remdo, clipboardPayload);

    await waitFor(() => {
      const outlineA = readOutline(remdo);
      const noteIds = outlineA.map((note) => note.noteId);

      expect(noteIds.filter((noteId) => noteId === 'note2')).toHaveLength(0);
      expect(noteIds.filter((noteId) => noteId === 'note4')).toHaveLength(0);
      expect(new Set(noteIds).size).toBe(noteIds.length);
      expect(readOutline(secondary)).toEqual(outlineA);
    });
  });

  it('syncs immediate structural cut removal and the later same-document paste', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const secondary = await createCollabPeer(remdo);

    await selectStructuralNotes(remdo, 'note2');
    const clipboardPayload = await cutSelection(remdo);

    const afterCut = `
      - note1
          - id:: note1
      - note3
          - id:: note3
    `;
    expect(remdo).toMatchOutline(afterCut);

    await waitFor(() => {
      expect(secondary).toMatchOutline(afterCut);
    });

    await placeCaretAtNote(secondary, 'note1', Number.POSITIVE_INFINITY);
    await typeText(secondary, ' remote');
    await waitFor(() => {
      expect(remdo).toMatchOutline(`
        - note1 remote
            - id:: note1
        - note3
            - id:: note3
      `);
    });

    await placeCaretAtNote(remdo, 'note3', Number.POSITIVE_INFINITY);
    await pastePayload(remdo, clipboardPayload);

    const expectedOutline = `
      - note1 remote
          - id:: note1
      - note3
          - id:: note3
      - note2
          - id:: note2
    `;

    await waitFor(() => {
      expect(remdo).toMatchOutline(expectedOutline);
      expect(secondary).toMatchOutline(expectedOutline);
    });
  });

  it('regenerates a cut id that a peer reintroduces before paste', meta({ fixture: 'flat' }), async ({ remdo }) => {
    const secondary = await createCollabPeer(remdo);

    await selectStructuralNotes(remdo, 'note2');
    const clipboardPayload = await cutSelection(remdo);
    await waitFor(() => {
      expect(readOutline(secondary)).toEqual(readOutline(remdo));
    });

    await secondary.mutate(() => {
      const collision = $createListItemNode();
      collision.append($createTextNode('collision'));
      $setState(collision, noteIdState, 'note2');
      $getNoteByText('note3').insertAfter(collision);
    });
    await waitFor(() => {
      expect(readOutline(remdo)).toEqual(readOutline(secondary));
    });

    await placeCaretAtNote(remdo, 'note3', Number.POSITIVE_INFINITY);
    await pastePayload(remdo, clipboardPayload);

    await waitFor(() => {
      const outline = readOutline(remdo);
      const original = outline.find((note) => note.text === 'note2')!;
      const collision = outline.find((note) => note.text === 'collision')!;
      const noteIds = outline.map((note) => note.noteId);

      expect(original.noteId).toEqual(expect.any(String));
      expect(original.noteId).not.toBe('note2');
      expect(collision.noteId).toBe('note2');
      expect(new Set(noteIds).size).toBe(noteIds.length);
      expect(readOutline(secondary)).toEqual(outline);
    });
  });
});
