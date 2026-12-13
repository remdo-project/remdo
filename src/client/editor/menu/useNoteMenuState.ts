import { useEffect, useState } from 'react';
import { NoteRefusal } from '#note-sdk';
import type { EditorSession, HandleResult, NoteId, NoteListType } from '#note-sdk';

const LIST_TYPES: readonly NoteListType[] = ['bullet', 'number', 'check'];

interface NoteMenuState {
  folded: boolean;
  canToggleFold: boolean;
  childListTypeChanges: readonly NoteListType[];
}

const sameState = (a: NoteMenuState | null, b: NoteMenuState | null) =>
  a === b || (a !== null && b !== null && a.folded === b.folded && a.canToggleFold === b.canToggleFold
    && a.childListTypeChanges.join() === b.childListTypeChanges.join());

/** The menu's view of note `noteId`: undefined until known, null once the note is gone. */
export function useNoteMenuState(session: EditorSession, noteId: NoteId): NoteMenuState | null | undefined {
  const [known, setKnown] = useState<{ noteId: NoteId; state: NoteMenuState | null } | null>(null);

  useEffect(() => {
    let latest = 0;
    const note = session.note(noteId);
    // A dry run says whether an operation would change the note.
    const changes = (dryRun: Promise<HandleResult>) => dryRun.then(
      (result) => result.changed,
      (error: unknown) => {
        if (error instanceof NoteRefusal && error.code !== 'NOT_FOUND') return false;
        throw error;
      },
    );
    const check = async () => {
      const run = ++latest;
      let state: NoteMenuState | null;
      let failure: unknown = null;
      try {
        // Read with the rest at the check's start, so one state describes one moment.
        const canToggleFold = note.canToggleFold();
        const [read, ...outcomes] = await Promise.all([
          note.read({ depth: 1 }),
          ...LIST_TYPES.map((listType) => changes(note.setListType(listType, { dryRun: true }))),
        ]);
        state = {
          folded: read.kind === 'outlineNote' && (read.folded ?? false),
          canToggleFold,
          childListTypeChanges: LIST_TYPES.filter((_, index) => outcomes[index]),
        };
      } catch (error) {
        state = null;
        if (!(error instanceof NoteRefusal)) failure = error;
      }
      // A check that started earlier may finish later, with a view or failure an edit since has
      // outdated; a lasting failure fails the latest check too.
      if (run !== latest) return;
      // Keeping the previous view while nothing in it changed spares the menu a render per edit.
      setKnown((known) => (known?.noteId === noteId && sameState(known.state, state) ? known : { noteId, state }));
      if (failure !== null) throw failure;
    };
    void check();
    const unsubscribe = session.subscribe(() => void check());
    return () => {
      // No run in flight matches once the menu stops watching.
      latest += 1;
      unsubscribe();
    };
  }, [session, noteId]);

  return known?.noteId === noteId ? known.state : undefined;
}
