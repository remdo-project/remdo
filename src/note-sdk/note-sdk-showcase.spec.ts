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

    it('reads the open document, then a note by the reference Read gave it', meta({ fixture: 'tree' }), async ({ remdo }) => {
      const { document, notes } = remdo.editorSession;

      const read = await document.read();
      expect(read.children!.map(({ text }) => text)).toEqual(['note1', 'note2']);
      // Any note is a handle away: references are what Read gives, passed back unchanged.
      const note2 = await notes.note(read.children![1]!.ref).read();
      expect(note2.children!.map(({ text }) => text)).toEqual(['note3']);
    });

    it('follows backlinks to list the titles of referring notes', meta({ fixture: 'links' }), async ({ remdo }) => {
      const { note, notes } = remdo.editorSession;
      const refs = await note('note2').backlinks.children();
      const sources = await Promise.all(refs.map(ref => notes.read(ref, { depth: 0 })));

      // note4 links to note2 twice in its body and appears once in the list.
      expect(sources.map(({ text }) => text)).toEqual(['note4']);
    });

    it('inserts a note, then a child under the reference it gave', meta({ fixture: 'flat' }), async ({ remdo }) => {
      const { document, notes } = remdo.editorSession;

      const { ref } = await document.insert({ text: 'Conversation summary' });
      const summary = notes.note(ref);
      await summary.insert({ text: 'Follow up' });
      await summary.setListType('check');
      expect(remdo).toMatchDocument('- note1\n- note2\n- note3\n- Conversation summary\n    - [ ] Follow up');
    });

    it('asks whether an operation would apply with a dry run, which changes nothing', meta({ fixture: 'tree-list-types' }), async ({ remdo }) => {
      const note1 = remdo.editorSession.note('note1');

      await expect(note1.setListType('check', { dryRun: true })).resolves.toMatchObject({ changed: true });
      // Setting the list type the children already have succeeds without changing anything.
      await expect(note1.setListType('number', { dryRun: true })).resolves.toMatchObject({ changed: false });
      expect(remdo).toMatchDocument('- note1\n    1. note2\n- note3\n    - [ ] note4\n- note5\n    - note6');
    });

    it('folds and zooms to a note of the open document by its ID', meta({ fixture: 'tree' }), async ({ remdo }) => {
      const { note } = remdo.editorSession;
      const note2 = note('note2');
      // The same offer the menu and toolbar show: a leaf has nothing to fold.
      expect([note2.canToggleFold(), note('note1').canToggleFold()]).toEqual([true, false]);

      await note2.setFolded(true);
      // A note without children has nothing to fold, so this resolves without a change.
      await note('note1').setFolded(true);
      await note2.zoom();

      await expect(note2.read({ depth: 0 })).resolves.toMatchObject({ folded: true });
      await expect(note('note1').read({ depth: 0 })).resolves.toMatchObject({ folded: false });
      await vi.waitFor(() => expect(getNoteElement(remdo, 'note2')).toHaveAttribute('data-zoom-root', 'true'));
    });

    it('toggles the selected range, while a handle toggles only its own note', meta({ fixture: 'flat' }), async ({ remdo }) => {
      const { document, note, selection } = remdo.editorSession;
      await selectNoteRange(remdo, 'note1', 'note2');
      expect([selection.includes('note2'), selection.includes('note3')]).toEqual([true, false]);

      selection.toggleChecked();
      await note('note3').toggleChecked();

      await vi.waitFor(async () => {
        const { children } = await document.read();
        expect(children).toMatchObject([{ checked: true }, { checked: true }, { checked: true }]);
      });
    });

    it('walks document content through one deep read, bodies included', meta({ fixture: 'editor-showcase' }), async ({ remdo }) => {
      const document = await remdo.editorSession.document.read({ depth: 3 });
      const named = (parent: NoteRead, text: string) => parent.children!.find((note) => note.text === text)!;

      // A note's body is a child of its own kind, read as the Markdown that spells it.
      expect(named(document, 'Note with body').children!.map(({ kind, text }) => [kind, text])).toEqual([
        ['body', 'Body has **rich text** and a [note link](note:checkDone)\\\nSecond body line\\\nThird body line'],
      ]);
      // Each child shows its own marker, which is how a list reads as a checklist. An outline
      // note's fields are there once its kind says so.
      const checklist = named(document, 'Checklist').children!.flatMap((note) => (
        note.kind === 'outlineNote' ? [[note.text, note.marker.checkbox, note.checked]] : []
      ));
      expect(checklist).toEqual([
        ['Done task', true, true],
        ['Open task', true, false],
      ]);
    });

    it('rereads after a change notice and handles a deleted note', meta({ fixture: 'tree' }), async ({ remdo }) => {
      const { subscribe } = remdo.editorSession;
      const note = remdo.editorSession.note('note2');
      const checkedOf = (read: NoteRead) => read.kind === 'outlineNote' && read.checked;
      let checked: boolean | null = checkedOf(await note.read());
      // Notifications tell the consumer to reread; they carry no state.
      const unsubscribe = subscribe(() => {
        note.read().then(
          (read) => { checked = checkedOf(read); },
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
