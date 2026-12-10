/**
 * Consumer examples of the current experimental editor-session SDK surface.
 *
 * Example names identify the consumer lesson; comments distinguish related
 * lessons within a workflow. docs/dev/sdk.md owns the showcase conventions.
 * Uses the existing editor fixtures and real SDK adapter.
 */
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { getNoteElement, meta, placeCaretAtNote, selectNoteRange } from '#tests';
import { NoteRefusal } from '#note-sdk';
import type { NoteRead } from '#note-sdk';

describe('note SDK showcase', () => {
  describe('editor session', () => {
    it('reads current eligibility and observes it as focus changes', meta({ fixture: 'tree' }), async ({ remdo }) => {
      const editorSession = remdo.editorSession;
      await placeCaretAtNote(remdo, 'note1');
      expect(editorSession.focus.canToggleFold()).toBe(false);

      let canFold = editorSession.focus.canToggleFold();
      const unsubscribe = editorSession.subscribeCapabilities(() => {
        canFold = editorSession.focus.canToggleFold();
      });
      onTestFinished(unsubscribe);
      await placeCaretAtNote(remdo, 'note2');
      await vi.waitFor(() => expect(canFold).toBe(true));
      unsubscribe();
    });

    it('reads the document by reference, then a note by the reference Read gave it', meta({ fixture: 'tree' }), async ({ remdo }) => {
      const { documentId, notes } = remdo.editorSession;

      const document = await notes.read(`${documentId}/README.md`);
      expect(document.children!.map(({ text }) => text)).toEqual(['note1', 'note2']);
      // Each note read is a handle away: references are what Read gives, passed back unchanged.
      const note2 = await notes.note(document.children![1]!.ref).read();
      expect(note2.children!.map(({ text }) => text)).toEqual(['note3']);
    });

    it('applies a call\'s operations together, or none of them', meta({ fixture: 'flat' }), async ({ remdo }) => {
      const { documentId, notes } = remdo.editorSession;
      const document = `${documentId}/README.md`;

      const { results } = await notes.call([
        { op: 'insert', parent: document, text: '- Conversation summary\n    - Follow up\n' },
      ]);
      await notes.note(results[0]!.refs![0]!).setListType('check');
      expect(remdo).toMatchDocument('- note1\n- note2\n- note3\n- Conversation summary\n    - [ ] Follow up');

      // The second operation names no note, so the first is not applied either.
      const refused = notes.call([
        { op: 'insert', parent: document, text: '- Lost\n' },
        { op: 'setText', target: `${documentId}_missing`, text: 'x' },
      ]);
      await expect(refused).rejects.toMatchObject({ code: 'NOT_FOUND', index: 1 });
      expect(remdo).toMatchDocument('- note1\n- note2\n- note3\n- Conversation summary\n    - [ ] Follow up');
    });

    it('asks whether an operation would apply with a dry run, which changes nothing', meta({ fixture: 'tree-list-types' }), async ({ remdo }) => {
      const note1 = remdo.editorSession.notes.note(`${remdo.editorSession.documentId}_note1`);

      await expect(note1.setListType('check', { dryRun: true })).resolves.toMatchObject({ changed: true });
      // Setting the list type the children already have succeeds without changing anything.
      await expect(note1.setListType('number', { dryRun: true })).resolves.toMatchObject({ changed: false });
      expect(remdo).toMatchDocument('- note1\n    1. note2\n- note3\n    - [ ] note4\n- note5\n    - note6');
    });

    it('folds and zooms to a note of the open document through its handle', meta({ fixture: 'tree' }), async ({ remdo }) => {
      const { documentId, notes } = remdo.editorSession;
      const note2 = notes.note(`${documentId}_note2`);

      await note2.setFolded(true);
      // A note without children has nothing to fold, so this resolves without a change.
      await notes.note(`${documentId}_note1`).setFolded(true);
      await note2.zoom();

      expect((await note2.read({ depth: 0 })).folded).toBe(true);
      expect((await notes.note(`${documentId}_note1`).read({ depth: 0 })).folded).toBe(false);
      await vi.waitFor(() => expect(getNoteElement(remdo, 'note2')).toHaveAttribute('data-zoom-root', 'true'));
      // Only a note of the open document folds or zooms here.
      await expect(notes.note('other_note1').zoom()).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('uses the selected range when a contextual target belongs to it', meta({ fixture: 'flat' }), async ({ remdo }) => {
      const { documentId, notes, selection } = remdo.editorSession;
      await selectNoteRange(remdo, 'note1', 'note2');

      selection.toggleChecked({ noteId: 'note2' });

      await vi.waitFor(async () => {
        const { children } = await notes.read(`${documentId}/README.md`);
        expect(children!.map(({ checked }) => checked)).toEqual([true, true, false]);
      });
    });

    it('walks document content through one deep read, bodies included', meta({ fixture: 'editor-showcase' }), async ({ remdo }) => {
      const { documentId, notes } = remdo.editorSession;
      const document = await notes.read(`${documentId}/README.md`, { depth: 3 });
      const named = (parent: NoteRead, text: string) => parent.children!.find((note) => note.text === text)!;

      // A note's body is a child of its own kind, read as the Markdown that spells it.
      expect(named(document, 'Note with body').children!.map(({ kind, text }) => [kind, text])).toEqual([
        ['body', 'Body has **rich text** and a [note link](note:checkDone)\\\nSecond body line\\\nThird body line'],
      ]);
      // Each child shows its own marker, which is how a list reads as a checklist.
      expect(named(document, 'Checklist').children!.map(({ text, marker, checked }) => [text, marker!.checkbox, checked])).toEqual([
        ['Done task', true, true],
        ['Open task', true, false],
      ]);
    });

    it('rereads after a change notice and handles a deleted note', meta({ fixture: 'tree' }), async ({ remdo }) => {
      const { documentId, notes, subscribe } = remdo.editorSession;
      const note = notes.note(`${documentId}_note2`);
      let checked: boolean | null | undefined = (await note.read()).checked;
      // Notifications tell the consumer to reread; they carry no state.
      const unsubscribe = subscribe(() => {
        note.read().then(
          (read) => { checked = read.checked; },
          (error: unknown) => {
            if (!(error instanceof NoteRefusal) || error.code !== 'NOT_FOUND') throw error;
            checked = null;
          },
        );
      });
      onTestFinished(unsubscribe);

      await note.setChecked(true);
      await vi.waitFor(() => expect(checked).toBe(true));

      await placeCaretAtNote(remdo, 'note2');
      remdo.editorSession.selection.delete();
      await vi.waitFor(() => expect(checked).toBeNull());
      unsubscribe();
    });
  });
});
